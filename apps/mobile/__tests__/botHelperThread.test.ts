/**
 * @jest-environment jsdom
 */

/**
 * A BOT'S HELPERS ARE TUCKED AWAY, AND EACH HAS A THREAD A PERSON CAN WRITE IN.
 *
 * Dev, 2026-12-21: "how do we show helpers in the UI and being able to message helpers/threads", then "humans should
 * barely ever need to interact with helpers and even bots, this is more on an optional thing". So the bot's panel
 * shows its helpers as one quiet line, closed until pressed; a helper opens its thread, the bot chat drawn over the
 * helper's own note (its task and status in the header, its Progress list under it), and a line sent there goes
 * straight into that note, addressed to the helper, with no chat ticket. An ended helper's thread has no box.
 *
 * Sabotage: sending through the chat ticket again (dropping `direct` in `BotChatScreen`) fails the "no ticket" check;
 * drawing the helpers open fails the "closed until pressed" check. Fake names and values only.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { describe, expect, jest, test } from "@jest/globals";
import { act } from "react";
import { parseMail } from "@context/shared/src/mail.cjs";
import { endedWords, helpersOf, progressOf, progressWords } from "../features/console/files/folderPage/areas/botHelpers";
import { helperDelivery } from "../features/botChat/BotChatView";
import { fakeIO, page, status } from "./botRunner/fixtures";
import { all, one, press, strip } from "./projectPage/fixtures";

/*
  "Earlier today" is a calendar day: a helper that ended 30 minutes ago is
  yesterday's in the first half hour after midnight, and this test failed then.
  The clock is pinned to midday so every relative time below stays in one day.
*/
const midday = new Date();
midday.setHours(12, 0, 0, 0);
jest.useFakeTimers({ now: midday, advanceTimers: true });

const LIVE = "bots/steve-jobs/helpers/2026-12-21-draft-pricing-notes.md";
const ENDED = "bots/steve-jobs/helpers/2026-12-21-check-webhook-logs.md";
const soon = new Date(Date.now() + 4 * 3_600_000).toISOString();
const before = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const helperProps = (task: string, more: Record<string, string> = {}) => ({
  kind: "helper",
  helper: "Claude",
  via: "Steve Jobs",
  bot: "steve-jobs",
  mail: "claude-via-steve-jo-a3f1",
  helper_id: "hlp_0123456789abcdef",
  task,
  status: "working",
  started: before(12),
  ends: soon,
  ...more,
});
const LIVE_NOTE = [
  "# Draft pricing notes",
  "",
  "## Progress",
  "",
  "- [x] Read the invoices",
  "- [x] Pull the price pages",
  "- [ ] Draft the three options",
  "",
  "```mail",
  `- ${before(10)} claude-via-steve-jo-a3f1 (Claude) to steve-jobs: Pulled the invoices.`,
  "```",
  "",
].join("\n");
const ENDED_NOTE = ["# Check the webhook logs", "", "```mail", `- ${before(30)} claude-via-steve-jo-a3f1 (Claude) to steve-jobs: Done, summary sent.`, "```", ""].join("\n");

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

const HELPER_NOTES = [
  { path: LIVE, properties: helperProps("Draft pricing notes") },
  { path: ENDED, properties: helperProps("Check the webhook logs", { status: "done", ended: before(30) }) },
];

/** The Bots page, the bot's panel open from its chat's header. */
async function openPanel() {
  const mail = withMail({ [LIVE]: LIVE_NOTE, [ENDED]: ENDED_NOTE });
  const container = await page(mail.io, { notes: HELPER_NOTES, create: async () => undefined });
  await press(one("areas-bot-Steve Jobs", container));
  await settle();
  await press(one("bot-chat-header"));
  await settle();
  return mail;
}

describe("a helper's progress and end, from its note", () => {
  test("its Progress list, and the words in place of the box once it ended", () => {
    const steps = progressOf(LIVE_NOTE);
    expect(steps).toEqual([
      { text: "Read the invoices", done: true },
      { text: "Pull the price pages", done: true },
      { text: "Draft the three options", done: false },
    ]);
    expect(progressWords(steps)).toBe("Progress 2 of 3");
    expect(progressWords(progressOf("# A note\n\nNo steps.\n"))).toBeNull();
    // Steps under another heading are not its progress.
    expect(progressOf("## Progress\n\n- [ ] One\n\n## Notes\n\n- [ ] Not a step\n")).toHaveLength(1);
    const [, ended] = helpersOf({ name: "Steve Jobs", card: { path: "bots/steve-jobs/about.md" } }, HELPER_NOTES);
    expect(ended!.mail).toBe("claude-via-steve-jo-a3f1");
    expect(endedWords(ended!)).toMatch(/^Done at \d{1,2}:\d{2}\s?(am|pm)\.$/i);
  });
});

describe("a managed run's helper: Seen once its hook handed a line over (SUPA-273)", () => {
  const card = { name: "Steve Jobs", card: { path: "bots/steve-jobs/about.md" } };
  const managed = (harness: string, more: Record<string, string> = {}) =>
    helpersOf(card, [{ path: LIVE, properties: { kind: "helper", helper: "Claude", task: "projects/p/about.md (code)", status: "working", started: before(12), ends: soon, harness, ...more } }])[0]!;

  test("a Claude Code helper is live, and its seen: line is when the newest handed-over line was written", () => {
    const seen = before(2);
    const helper = managed("claude-code", { seen });
    expect(helper.live).toBe(true);
    expect(helper.seenAt).toBe(Date.parse(seen));
    expect(managed("claude-code", { seen: "none" }).seenAt).toBeNull();
    expect(helperDelivery(helper, Date.parse(seen))).toBe("Seen");
    expect(helperDelivery(helper, Date.parse(seen) - 60_000)).toBe("Seen");
    expect(helperDelivery(helper, Date.parse(seen) + 60_000)).toBe("Read at its next check");
  });

  test("a Codex or Antigravity helper has no live delivery, and says so", () => {
    for (const harness of ["codex", "antigravity"]) {
      const helper = managed(harness);
      expect(helper.live).toBe(false);
      expect(helperDelivery({ seenAt: helper.seenAt ?? null, afterFinish: helper.live === false }, Date.now())).toBe("Read after it finishes");
    }
  });

  test("a start_helper helper, with no harness line, keeps its words", () => {
    const [helper] = helpersOf(card, HELPER_NOTES);
    expect(helper!.live).toBeUndefined();
    expect(helperDelivery({ seenAt: helper!.seenAt ?? null, afterFinish: helper!.live === false }, Date.now())).toBe("Read at its next check");
  });
});

describe("the bot's panel and a helper's thread", () => {
  test("the helpers are one quiet line, closed until pressed", async () => {
    await openPanel();
    expect(strip(one("bot-panel-helpers").textContent)).toBe("1 helper working · Helpers");
    expect(all(`bot-panel-helper-${LIVE}`)).toHaveLength(0);
    await press(one("bot-panel-helpers-toggle"));
    expect(strip(one(`bot-panel-helper-${LIVE}`).textContent)).toBe("Draft pricing notes · Working · 12 min");
    expect(strip(one("bot-panel-helpers").textContent)).toContain("1 done earlier today");
  });

  test("a helper opens its thread; a line goes straight into its note, to the helper, with no chat ticket", async () => {
    const { notes, calls } = await openPanel();
    await press(one("bot-panel-helpers-toggle"));
    await press(one(`bot-panel-helper-${LIVE}`));
    await settle();
    expect(all("bot-chat")).toHaveLength(1);
    expect(strip(one("bot-chat-header").textContent)).toBe("Draft pricing notesSteve Jobs · Working · 12 min");
    expect(strip(one("helper-progress").textContent)).toContain("Progress 2 of 3");
    expect(document.body.textContent).toContain("Pulled the invoices.");
    const box = document.querySelector<HTMLTextAreaElement>("[data-testid=bot-chat] textarea");
    expect(box?.getAttribute("placeholder")).toBe("Message Steve Jobs");
    const chatsBefore = calls.filter((call) => call[0] === "chat").length;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Skip the enterprise tier");
      box!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      box!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle();
    await settle();
    expect(calls.filter((call) => call[0] === "chat")).toHaveLength(chatsBefore);
    const events = parseMail(notes.get(LIVE)!).events;
    expect(events[events.length - 1]).toMatchObject({ from: "@nora", to: "claude-via-steve-jo-a3f1", mailKind: "ask", text: "Skip the enterprise tier" });
    // The reader's own chat with the bot is untouched.
    expect(notes.has("bots/steve-jobs/mail/nora.md")).toBe(false);
    expect(strip(one("bot-chat-delivery").textContent)).toContain("Read at its next check");
  });

  test("an ended helper's thread has no box, only when it ended", async () => {
    await openPanel();
    await press(one("bot-panel-helpers-toggle"));
    await press(one("bot-panel-helpers-ended"));
    await press(one(`bot-panel-helper-${ENDED}`));
    await settle();
    expect(document.body.textContent).toContain("Done, summary sent.");
    expect(strip(one("bot-chat-ended").textContent)).toMatch(/^Done at /);
    expect(document.querySelector("[data-testid=bot-chat] textarea")).toBeNull();
  });
});
