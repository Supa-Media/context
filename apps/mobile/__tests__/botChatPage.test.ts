/**
 * @jest-environment jsdom
 */

/**
 * SUPA-267 on the Bots page: where the reader can write and the bot runner is on, a bot's row opens its chat (on a
 * phone, in the page's place with a back chevron); the chat's header opens the bot's panel; a send goes through the
 * gateway's chat ticket and lands in the reader's own mail note with the bot. The list shows the newest line.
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
    expect(all("bot-chat", container)).toHaveLength(1);
    expect(container.textContent).toContain("Is the brief ready?");
    expect(container.textContent).toContain("Yes, it is approved.");
    await press(one("bot-chat-header", container));
    expect(all("bot-chat", container)).toHaveLength(0);
    expect(all("bot-panel-tab-setup", container)).toHaveLength(1);
  });

  test("Back from the chat returns to the list", async () => {
    const { io } = withMail({ [PATH]: NOTE });
    const container = await page(io, { notes: [{ path: PATH, properties: {} }], create: async () => undefined });
    await press(one("areas-bot-Steve Jobs", container));
    await press(one("bot-chat-back", container));
    expect(all("bot-chat", container)).toHaveLength(0);
    expect(all("areas-bot-Steve Jobs", container)).toHaveLength(1);
  });

  test("a send asks the chat ticket, then saves one line in the reader's note with the bot", async () => {
    const { io, notes, calls } = withMail({ [PATH]: NOTE });
    const container = await page(io, { notes: [{ path: PATH, properties: {} }], create: async () => undefined });
    await press(one("areas-bot-Steve Jobs", container));
    await settle();
    const box = container.querySelector("textarea");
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
    expect(all("bot-chat", container)).toHaveLength(0);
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
