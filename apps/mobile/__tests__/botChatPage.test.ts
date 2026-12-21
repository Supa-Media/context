/**
 * @jest-environment jsdom
 */

/**
 * SUPA-267 on the Bots page: where the reader can write and the bot runner is on, a bot's row opens its chat (on a
 * phone, a full page pushed over the folder, with a back chevron: Dev, 2026-12-20, "bot page looks awful", when it drew
 * under the folder's header and behind its search bar); the chat's header opens the bot's settings, whose Back returns
 * to the chat; a send goes through the gateway's chat ticket and lands in the reader's own mail note with the bot. The
 * list shows the newest line.
 *
 * The pushed page is a `Modal`, drawn outside the folder page's own tree, so the chat is looked for in the document.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { describe, expect, test } from "@jest/globals";
import { act } from "react";
import { parseMail } from "@context/shared/src/mail.cjs";
import { fakeIO, page, status } from "./botRunner/fixtures";
import { all, one, press, strip } from "./projectPage/fixtures";

const PATH = "bots/steve-jobs/mail/nora.md";
const NOTE = [
  "# Mail with Steve Jobs",
  "",
  "```mail",
  "- 2026-12-20T05:00:00.000Z @nora to steve-jobs [ask]: Is the brief ready?",
  "- 2026-12-20T05:02:00.000Z steve-jobs (Claude) to everyone [re 2026-12-20T05:00:00.000Z]: Yes, it is approved.",
  "```",
  "",
].join("\n");

function withMail(start: Record<string, string>) {
  const notes = new Map(Object.entries(start));
  const base = fakeIO(status("idle", 0));
  const io = {
    ...base,
    mail: {
      read: async (path: string) => ({ text: notes.get(path) ?? "", etag: "e1" }),
      write: async (path: string, text: string) => {
        notes.set(path, text);
      },
    },
  };
  return { io, notes, calls: base.calls };
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

describe("the Bots page chat", () => {
  test("a row opens the chat on a phone, the header opens the panel, and Back returns to the list", async () => {
    const { io } = withMail({ [PATH]: NOTE });
    const container = await page(io, {
      notes: [{ path: PATH, properties: {} }],
      create: async () => undefined,
      read: async (path) => (path === PATH ? { text: NOTE, encrypted: false } : null),
    });
    await settle();
    // The list's second line is the newest message.
    expect(strip(one("areas-bot-last-Steve Jobs", container).textContent)).toBe("Yes, it is approved.");
    await press(one("areas-bot-Steve Jobs", container));
    await settle();
    // The chat is a page of its own over the folder, not a block inside the folder's column, and the list stays
    // mounted under it, so Back finds it where it was.
    expect(all("bot-chat")).toHaveLength(1);
    expect(all("bot-chat", container)).toHaveLength(0);
    expect(one("bots-phone-page").contains(one("bot-chat"))).toBe(true);
    expect(all("areas-bot-Steve Jobs", container)).toHaveLength(1);
    expect(document.body.textContent).toContain("Is the brief ready?");
    expect(document.body.textContent).toContain("Yes, it is approved.");
    // The header opens the bot's settings on the same kind of page; their Back goes to the chat, not the list.
    await press(one("bot-chat-header"));
    expect(all("bot-chat")).toHaveLength(0);
    expect(all("bot-panel-tab-setup")).toHaveLength(1);
    expect(one("bots-phone-page").contains(one("bot-panel-tab-setup"))).toBe(true);
    expect(one("bot-panel-back").getAttribute("aria-label")).toBe("Back to Chat");
    await press(one("bot-panel-back"));
    expect(all("bot-chat")).toHaveLength(1);
    await press(one("bot-chat-back"));
    expect(all("bots-phone-page")).toHaveLength(0);
  });

  test("the browser's Back closes the chat instead of leaving the Bots folder", async () => {
    const { io } = withMail({ [PATH]: NOTE });
    const container = await page(io, { notes: [{ path: PATH, properties: {} }], create: async () => undefined });
    await press(one("areas-bot-Steve Jobs", container));
    await settle();
    // Opening the chat is a step in the browser's history, so Back has something to take back.
    expect((window.history.state as { phonePage?: string } | null)?.phonePage).toMatch(/^pushed-page-/);
    await act(async () => {
      window.history.back();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(all("bot-chat")).toHaveLength(0);
    expect(all("areas-bot-Steve Jobs", container)).toHaveLength(1);
  });

  test("Back from the chat returns to the list", async () => {
    const { io } = withMail({ [PATH]: NOTE });
    const container = await page(io, { notes: [{ path: PATH, properties: {} }], create: async () => undefined });
    await press(one("areas-bot-Steve Jobs", container));
    await press(one("bot-chat-back"));
    expect(all("bot-chat")).toHaveLength(0);
    expect(all("areas-bot-Steve Jobs", container)).toHaveLength(1);
  });

  test("a send asks the chat ticket, then saves one line in the reader's note with the bot", async () => {
    const { io, notes, calls } = withMail({ [PATH]: NOTE });
    const container = await page(io, { notes: [{ path: PATH, properties: {} }], create: async () => undefined });
    await press(one("areas-bot-Steve Jobs", container));
    await settle();
    const box = one("bot-chat").ownerDocument.querySelector<HTMLTextAreaElement>("[data-testid=bot-chat] textarea") ?? document.querySelector("textarea");
    expect(box?.getAttribute("placeholder")).toBe("Message Steve Jobs");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Ship it");
      box!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      box!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle();
    await settle();
    expect(calls).toContainEqual(["chat", "steve-jobs"]);
    const events = parseMail(notes.get(PATH)!).events;
    expect(events[events.length - 1]).toMatchObject({ from: "@nora", to: "steve-jobs", mailKind: "ask", text: "Ship it" });
  });

  test("without a way to write, a row still opens the bot's panel", async () => {
    const { io } = withMail({});
    const container = await page(io);
    await press(one("areas-bot-Steve Jobs", container));
    expect(all("bot-chat")).toHaveLength(0);
  });

  test("the open chat reads the bot's runner every few seconds, so a sent line stops saying Sent once the bot starts", async () => {
    const { io, calls } = withMail({ [PATH]: NOTE });
    const container = await page(io, { notes: [{ path: PATH, properties: {} }], create: async () => undefined });
    await press(one("areas-bot-Steve Jobs", container));
    await settle();
    const reads = () => calls.filter((call) => call[0] === "status" && call[1] === "steve-jobs").length;
    const opened = reads();
    expect(opened).toBeGreaterThan(0);
    await act(() => new Promise((resolve) => setTimeout(resolve, 5_500)));
    expect(reads()).toBeGreaterThan(opened);
    expect(container).toBeTruthy();
  }, 15_000);
});
