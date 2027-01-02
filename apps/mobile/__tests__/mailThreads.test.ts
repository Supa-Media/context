/**
 * @jest-environment jsdom
 */

/**
 * AGENT MAIL: ONE CARD PER GROUP OF MAILBOXES, SLACK-STYLE THREADS INSIDE, AND ITS OWN SEARCH.
 *
 * Dev2, 2026-11-28: "if 2 mailboxes frequently contact each other, they should just have 1 card on the left";
 * "it's not just pairs"; "The thread should live inside of the chat, sort of like a Slack thread"; "agent mail needs
 * its own search". Boards approved the same afternoon.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - key `gatherMailboxes` by path instead of the sorted mailboxes and "one card per group" fails;
 *  - drop `replyTo` from the thread box's write and "a reply in the thread" fails;
 *  - keep a reply in `top` and "replies leave the conversation" fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = "2026-11-28T17:49:00.000Z";
const mockNoteText: Record<string, string> = {
  "bots/grok-bot/mail/pipeline.md": `# Mail with Grok Bot\n\n\`\`\`mail\n- ${ROOT} pipeline (Grok) to everyone [used 1%]: #4577 conflicts on tex-boundary.json.\n- 2026-11-28T19:01:00.000Z grok-bot (Grok) to pipeline [used 0%] [re ${ROOT}]: Same handling as #4576.\n- 2026-11-28T19:15:00.000Z pipeline (Grok) to everyone [used 0%] [re ${ROOT}]: Merged and green.\n- 2026-11-28T19:20:00.000Z pipeline (Grok) to everyone [used 0%]: 2 PM watch is green.\n\`\`\`\n`,
  "bots/pipeline/mail/grok-bot.md": "# Mail with Pipeline\n\n```mail\n- 2026-11-27T21:00:00.000Z grok-bot (Grok) to everyone [used 1%]: PIP-7 is paused under the cap.\n```\n",
};
const mockWrites: { path: string; text: string; expectedEtag?: string }[] = [];
const mockReadNote = jest.fn(async ({ path }: { path: string }) => ({ path, text: mockNoteText[path] ?? "# Empty\n", etag: `etag-${(mockNoteText[path] ?? "").length}`, readOnly: false, encrypted: false }));

jest.mock("convex/react", () => ({
  useAction: () => mockReadNote,
  useQuery: () => [],
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
// The app's note read (`useReadNote`) goes to the gateway: here it is answered by this test's own `useAction`, under the
// name `files.readNote`.
jest.mock("../features/console/files/useReadNote", () => ({
  useReadNote: () =>
    (jest.requireMock("convex/react") as { useAction: (ref: unknown) => unknown }).useAction(
      (require("@context/convex/_generated/api") as { api: { functions: { files: { readNote: unknown } } } }).api.functions.files.readNote,
    ),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => ({ accessToken: "fake-token" }),
}));
jest.mock("../features/console/files/useWriteNote", () => ({
  useWriteNote: () => async (args: { path: string; text: string; expectedEtag?: string }) => {
    mockWrites.push(args);
    mockNoteText[args.path] = args.text;
    return { etag: "next", conflictCheck: null };
  },
}));

import { parseMail } from "@context/shared/src/mail.cjs";
import { conversationsOf, type MailNoteRow } from "../../../packages/mail/screens/page/model";
import { gatherMailboxes, mailboxesOf } from "../../../packages/mail/screens/page/mailboxes";
import { stateWords, threadStates, threadsOf } from "../../../packages/mail/screens/page/threads";
import { mailQueryOf, mailQueryTitle, mailboxNames, suggestedMailboxes } from "../../../packages/mail/screens/page/mailQuery";
import { MailPage } from "../../../packages/mail/screens/page/MailPage";
import type { MailRoute } from "../../../packages/mail/screens/page/MailRouteContext";
import { forgetMail, mailHitsAnswer, mailNotesAnswer } from "../../../packages/mail/screens/page/useMailNotes";
import { all, one, press, strip, windowOf } from "./projectPage/fixtures";

const ROWS: MailNoteRow[] = [
  { path: "bots/grok-bot/mail/pipeline.md", count: 4, threads: 1, joined: ["pipeline", "grok-bot"], last: { at: "2026-11-28T19:20:00.000Z", from: "pipeline", to: "everyone", used: 0, text: "2 PM watch is green." } },
  { path: "bots/pipeline/mail/grok-bot.md", count: 1, threads: 0, joined: ["grok-bot"], last: { at: "2026-11-27T21:00:00.000Z", from: "grok-bot", to: "everyone", used: 1, text: "PIP-7 is paused under the cap." } },
  { path: "bots/grok-bot/mail/nora.md", count: 1, joined: ["@nora", "grok-bot"], last: { at: "2026-11-25T19:12:00.000Z", from: "grok-bot", to: "everyone", used: 1, text: "Logo updated." } },
  { path: "areas/devops/mail/architect.md", count: 2, joined: ["architect", "pipeline", "grok-bot"], last: { at: "2026-11-28T18:00:00.000Z", from: "grok-bot", to: "everyone", used: 1, text: "Three of us here." } },
  { path: "products/search/speed-plan.md", count: 2, joined: ["builder", "reviewer"], last: { at: "2026-11-25T18:20:00.000Z", from: "reviewer", to: "builder", used: null, text: "Cold path ok." } },
];

describe("one card per group of mailboxes", () => {
  test("a mail folder's note is between its own mailbox, the one it is named for, and any other agent that wrote", () => {
    const [grokPipeline, , nora, devops, plan] = conversationsOf(ROWS, "areas", "@nora");
    expect(mailboxesOf(grokPipeline!)).toEqual(["grok-bot", "pipeline"]);
    expect(mailboxesOf(nora!)).toEqual(["grok-bot", "nora"]);
    expect(mailboxesOf(devops!)).toEqual(["devops", "architect", "pipeline", "grok-bot"]);
    expect(mailboxesOf(plan!)).toBeNull();
  });

  test("the notes between the same mailboxes are one conversation, whichever of them each line was written in", () => {
    const gathered = gatherMailboxes(conversationsOf(ROWS, "areas", "@nora"), "@nora");
    expect(gathered.map((each) => each.title)).toEqual(["Grok Bot ↔ Pipeline", "Architect, Devops, Grok Bot and Pipeline", "You ↔ Grok Bot", "Speed Plan"]);
    const pair = gathered[0]!;
    expect(pair.paths).toEqual(["bots/grok-bot/mail/pipeline.md", "bots/pipeline/mail/grok-bot.md"]);
    expect(pair.count).toBe(5);
    expect(pair.threads).toBe(1);
    // A person looking in at a bot's mail does not split it from the rest.
    expect(gathered.find((each) => each.path === "products/search/speed-plan.md")?.paths).toEqual(["products/search/speed-plan.md"]);
  });
});

describe("threads inside the conversation", () => {
  test("replies leave the conversation for their root's thread, oldest first; a reply whose root is gone stays", () => {
    const events = parseMail(mockNoteText["bots/grok-bot/mail/pipeline.md"]!).events;
    const orphan = { ...events[1]!, at: "2026-11-28T19:30:00.000Z", replyTo: "2020-01-01T00:00:00.000Z", text: "Lost root." };
    const { top, replies } = threadsOf([{ path: "a.md", events: [...events, orphan] }]);
    expect(top.map((message) => message.text)).toEqual(["#4577 conflicts on tex-boundary.json.", "2 PM watch is green.", "Lost root."]);
    expect(replies.get(`a.md|${ROOT}`)?.map((message) => message.text)).toEqual(["Same handling as #4576.", "Merged and green."]);
  });

  test("the gateway's answer keeps the open ask and the threads count, and a search's hits", () => {
    const answer = mailNotesAnswer({ kind: "mailNotes", complete: true, notes: [{ path: "a.md", count: 2, threads: 1, joined: [], waiting: { at: ROOT, from: "pipeline", to: "everyone" }, last: null }] });
    expect(answer?.notes[0]).toMatchObject({ threads: 1, waiting: { at: ROOT, from: "pipeline", to: "everyone" } });
    expect(mailHitsAnswer({ kind: "mailNotes", notes: [], hits: [{ path: "a.md", at: ROOT, from: "pipeline", replyTo: null, text: "x" }, { path: 5 }] })).toEqual([{ path: "a.md", at: ROOT, from: "pipeline", to: null, replyTo: null, text: "x" }]);
  });
});

describe("where each thread stands (projects/mail-threading, draft 3)", () => {
  const NOW = Date.parse("2026-12-03T06:00:00.000Z");
  const note = [
    "```mail",
    "- 2026-12-02T03:00:00.000Z steve-jobs to workhorse: [topic: Launch date] Can launch move up?",
    "- 2026-12-03T02:00:00.000Z billy to workhorse: [topic: Splice retry] Retry once.",
    "- 2026-12-03T03:00:00.000Z workhorse to billy [re 2026-12-03T02:00:00.000Z]: Done, run 42.",
    "- 2026-12-03T04:00:00.000Z grok-bot to everyone: [topic: Runner ladder] Moved a tier.",
    "- 2026-12-03T04:30:00.000Z grok-bot to everyone [close] [re 2026-12-03T04:00:00.000Z]: settled",
    "```",
  ].join("\n");
  const states = threadStates([{ path: "a.md", events: parseMail(note).events }], NOW);
  const of = (at: string) => states.get(`a.md|${at}`)!;
  const name = (mailName: string) => (mailName === "workhorse" ? "You" : mailName);

  test("an ask waits on its reader with how long, an answered one says so, and a closed one says who closed it", () => {
    expect(stateWords(of("2026-12-02T03:00:00.000Z"), name, NOW)).toEqual({ words: "Waiting on You · 27 h", tone: "warn" });
    expect(stateWords(of("2026-12-03T02:00:00.000Z"), name, NOW)).toEqual({ words: "Answered", tone: "ok" });
    expect(stateWords(of("2026-12-03T04:00:00.000Z"), name, NOW)).toEqual({ words: "Closed by grok-bot · 1 h", tone: "muted" });
  });

  test("a note to everyone that went quiet for a day closes itself, and says so", () => {
    const quiet = threadStates([{ path: "a.md", events: parseMail("```mail\n- 2026-12-01T00:00:00.000Z grok-bot to everyone: FYI\n```").events }], NOW);
    expect(stateWords([...quiet.values()][0]!, name, NOW)).toEqual({ words: "Closed after a quiet day", tone: "muted" });
  });
});

describe("one mailbox's mail (Dev2, 2026-11-28: \"see my poke bot and check which mail its been sending out quickly\")", () => {
  test("from: and to: name a mailbox, the rest are words, read as the gateway reads them", () => {
    expect(mailQueryOf("from:Poke  invoice")).toEqual({ from: "poke", to: null, words: "invoice" });
    expect(mailQueryOf("to:socials from:poke")).toEqual({ from: "poke", to: "socials", words: "" });
    expect(mailQueryOf("invoice")).toEqual({ from: null, to: null, words: "invoice" });
    expect(mailQueryTitle(mailQueryOf("from:poke "), "@nora")).toBe("Mail Poke sent");
    expect(mailQueryTitle(mailQueryOf("to:@nora"), "@nora")).toBe("Mail sent to you");
    expect(mailQueryTitle(mailQueryOf("invoice"), "@nora")).toBeNull();
  });

  test("typing a mailbox's name offers it, never once the search names one, and never 'everyone'", () => {
    const names = mailboxNames([{ joined: ["poke", "socials", "everyone", "@nora"] }, { joined: ["poke", "pipeline"] }]);
    expect(names).not.toContain("everyone");
    expect(suggestedMailboxes("pok", names, "@nora")).toEqual(["poke"]);
    expect(suggestedMailboxes("from:poke", names, "@nora")).toEqual([]);
    expect(suggestedMailboxes("", names, "@nora")).toEqual([]);
  });
});

describe("the page", () => {
  const roots: (() => void)[] = [];
  let searched: string[] = [];
  beforeEach(() => {
    forgetMail();
    mockWrites.length = 0;
    searched = [];
    (globalThis as { fetch: unknown }).fetch = async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { q?: string };
      if (body.q !== undefined) {
        searched.push(body.q);
        return { status: 200, json: async () => ({ kind: "mailNotes", notes: [], complete: true, hits: [{ path: "bots/grok-bot/mail/pipeline.md", at: "2026-11-28T19:15:00.000Z", from: "pipeline", replyTo: ROOT, text: "Merged and green." }] }) };
      }
      return { status: 200, json: async () => ({ kind: "mailNotes", notes: ROWS, complete: true }) };
    };
  });
  afterEach(() => {
    for (const unmount of roots.splice(0)) unmount();
  });

  async function mountPage(compact: boolean) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const route: MailRoute = { open: true, workspaceId: "ws-test", me: "@nora", openMail: () => {}, openHome: () => {}, openThread: () => {}, closeMail: () => {}, toggle: () => {} };
    await act(async () => {
      root.render(createElement(MailPage, { route, compact, onOpen: () => {}, onClose: () => {} }));
    });
    await settle();
  }
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  };

  test("the pair's card reads both notes as one conversation, a thread shows as its replies, and opens beside it", async () => {
    windowOf(1440);
    await mountPage(false);
    expect(all("mail-row-bots/pipeline/mail/grok-bot.md")).toHaveLength(0);
    expect(strip(one("mail-threads-bots/grok-bot/mail/pipeline.md").textContent)).toBe("1 thread");
    const thread = strip(one("mail-thread").textContent);
    expect(thread).toContain("PIP-7 is paused under the cap.");
    expect(thread).toContain("2 PM watch is green.");
    expect(thread).not.toContain("Same handling as #4576.");
    expect(strip(one("mail-replies").textContent)).toContain("2 replies");
    await press(one("mail-replies"));
    await settle();
    expect(strip(one("mail-thread-panel").textContent)).toContain("Same handling as #4576.");
    expect(all("mail-reply")).toHaveLength(2);
  });

  test("a reply in the thread is written under its root, in the root's note, and can go to the conversation too", async () => {
    windowOf(1440);
    await mountPage(false);
    await press(one("mail-replies"));
    await settle();
    const input = one("mail-thread-input") as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Thanks both.");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press(one("mail-thread-also"));
    await press(one("mail-thread-send"));
    await settle();
    expect(mockWrites.map((write) => write.path)).toEqual(["bots/grok-bot/mail/pipeline.md", "bots/grok-bot/mail/pipeline.md"]);
    expect(mockWrites[0]!.text).toMatch(new RegExp(`@nora to everyone \\[re ${ROOT.replace(/\./g, "\\.")}\\]: Thanks both\\.`));
    expect(mockWrites[1]!.text).toMatch(/@nora to everyone: Thanks both\.\n```/);
  });

  test("search asks the gateway, and a hit in a reply opens its conversation with the thread open at it", async () => {
    windowOf(1440);
    await mountPage(false);
    await act(async () => {
      const box = one("mail-search") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "merged");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await settle();
    expect(searched).toEqual(["merged"]);
    expect(all("mail-list")).toHaveLength(0);
    await press(one("mail-hit-bots/grok-bot/mail/pipeline.md"));
    await settle();
    expect(strip(one("mail-thread-panel").textContent)).toContain("Merged and green.");
  });

  const typeSearch = async (words: string) => {
    await act(async () => {
      const box = one("mail-search") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, words);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await settle();
  };

  test("a mailbox's name offers what it sent and what it was sent, and Sent searches from: it", async () => {
    windowOf(1440);
    await mountPage(false);
    await typeSearch("pipe");
    expect(all("mail-box-pipeline")).toHaveLength(1);
    await press(one("mail-box-pipeline-sent"));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await settle();
    expect(searched[searched.length - 1]).toBe("from:pipeline");
    expect(strip(one("mail-hits-title").textContent)).toContain("Mail Pipeline sent");
    expect(all("mail-boxes")).toHaveLength(0);
  });

  test("a sender's name in the conversation shows everything they sent", async () => {
    windowOf(1440);
    await mountPage(false);
    await press(all("mail-sender")[0]!);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await settle();
    expect(searched[searched.length - 1]).toMatch(/^from:(pipeline|grok-bot)$/);
    expect(all("mail-hits")).toHaveLength(1);
  });

  test("on a phone the thread takes the screen, with a way back to the conversation", async () => {
    windowOf(390);
    await mountPage(true);
    await press(one("mail-row-bots/grok-bot/mail/pipeline.md"));
    await settle();
    await press(one("mail-replies"));
    await settle();
    expect(all("mail-thread")).toHaveLength(0);
    expect(all("mail-thread-panel")).toHaveLength(1);
    await press(one("mail-thread-back"));
    expect(all("mail-thread")).toHaveLength(1);
  });

  test("clearing the search puts the cursor back in it", async () => {
    windowOf(1440);
    await mountPage(false);
    await typeSearch("merged");
    act(() => one("mail-search-clear").focus());
    await press(one("mail-search-clear"));
    await settle();
    expect((one("mail-search") as HTMLInputElement).value).toBe("");
    expect(document.activeElement).toBe(one("mail-search"));
  });
});
