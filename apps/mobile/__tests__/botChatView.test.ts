/**
 * @jest-environment jsdom
 */

/**
 * SUPA-267: a person's chat with a bot, on the glass and through its hook.
 *
 * The view: bubbles both ways, a centred line for anyone else, the delivery line under the newest send only, the
 * working dots, the empty and not-set-up states, and what must not be there (an urgent toggle, edit, unsend,
 * tapbacks, the paperclip). The hook: a send asks the gateway's chat ticket first and then saves one line signed with
 * the ticket's sender and time, with the version it read; a refused ticket writes nothing.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { ConvexError } from "convex/values";
import { createRoot, type Root } from "react-dom/client";
import { parseMail } from "@context/shared/src/mail.cjs";
import { BotChatView, type BotChatViewModel } from "../../../packages/bots/screens/chat/BotChatView";
import { chatEntriesOf, type BotReach } from "../../../packages/bots/screens/chat/botChatModel";
import { useBotChat, type BotChatInput, type ChatNoteIO } from "../../../packages/bots/screens/chat/useBotChat";

const NOTE = [
  "# Mail with Helper Bot",
  "",
  "```mail",
  "- 2026-12-20T05:00:00.000Z @demo to helper-bot [ask]: can you check the build?",
  "- 2026-12-20T05:02:00.000Z helper-bot (Claude) to everyone [re 2026-12-20T05:00:00.000Z]: Green on main.",
  "- 2026-12-20T05:03:00.000Z manager-bot (Claude) to helper-bot: keep the deploy small",
  "- 2026-12-20T05:06:00.000Z @demo to helper-bot [ask]: ship it",
  "```",
  "",
].join("\n");
const NOW = Date.parse("2026-12-20T05:06:30.000Z");

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(element: ReturnType<typeof createElement>): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(element));
  return host;
}

const byTest = (el: HTMLElement, id: string) => el.querySelectorAll(`[data-testid="${id}"]`);
const byTestStart = (el: HTMLElement, start: string) => el.querySelectorAll(`[data-testid^="${start}"]`);

function view(over: Partial<BotChatViewModel> = {}): BotChatViewModel {
  return {
    name: "Helper Bot",
    reach: "online",
    phase: "listed",
    entries: chatEntriesOf(NOTE, "@demo", ["helper-bot"]),
    pending: null,
    woke: false,
    error: null,
    send: () => {},
    retry: () => {},
    ...over,
  };
}

const draw = (over: Partial<BotChatViewModel> = {}) =>
  mount(createElement(BotChatView, { view: view(over), face: () => null, onOpenPanel: () => {}, now: NOW }));

describe("BotChatView", () => {
  test("bubbles both ways, one centred line for anyone else, and the delivery line under the newest send only", () => {
    const el = draw();
    expect(el.textContent).toContain("can you check the build?");
    expect(el.textContent).toContain("Green on main.");
    expect(byTest(el, "bot-chat-system")).toHaveLength(1);
    expect(el.textContent).toContain("Manager bot added a note");
    const delivery = byTest(el, "bot-chat-delivery");
    expect(delivery).toHaveLength(1);
    expect(delivery[0]!.textContent).toMatch(/· Sent$/);
    expect(byTest(el, "bot-chat-avatar")).toHaveLength(1);
  });

  const states: [Partial<BotChatViewModel>, RegExp][] = [
    [{ woke: true }, /Delivered · Helper Bot is starting$/],
    [{ reach: "working" }, /Helper Bot is working on it$/],
    [{ reach: "offline" }, /^Sent · Helper Bot is offline and gets this when it's back$/],
    [{ reach: "limit" }, /^Sent · Helper Bot is at today's limit$/],
    [{ reach: "checkin", checksEvery: 15 }, /^Sent · Helper Bot sees this at its next check-in, about 15 min$/],
    [{ pending: { text: "one more", at: NOW, failed: false } }, /^Sending…$/],
    [{ pending: { text: "one more", at: NOW, failed: true } }, /^Didn't send. Try again$/],
  ];
  test.each(states)("delivery state %o", (over, words) => {
    const el = draw(over);
    const delivery = byTest(el, "bot-chat-delivery");
    expect(delivery).toHaveLength(1);
    expect(delivery[0]!.textContent).toMatch(words);
  });

  test("a sent line past 60 s says it is still waiting", () => {
    const el = mount(createElement(BotChatView, { view: view(), face: () => null, onOpenPanel: () => {}, now: NOW + 61_000 }));
    expect(byTest(el, "bot-chat-delivery")[0]!.textContent).toMatch(/Sent · still waiting$/);
  });

  test("the Replied line clears once the bot reply bubble sits below the send (chat-ui-spec section 4)", () => {
    const replied = NOTE.replace("ship it", "ship it\n- 2026-12-20T05:07:00.000Z helper-bot (Claude) to everyone [re 2026-12-20T05:06:00.000Z]: Shipping now.\n```");
    const el = draw({ entries: chatEntriesOf(replied, "@demo", ["helper-bot"]) });
    expect(el.textContent).toContain("Shipping now.");
    expect(byTest(el, "bot-chat-delivery")).toHaveLength(0);
  });

  test("a failed send shows one line, not a second error line above the composer", () => {
    const el = draw({ pending: { text: "one more", at: NOW, failed: true }, error: "That didn't send. Try again." });
    expect(byTest(el, "bot-chat-delivery")).toHaveLength(1);
    expect(byTest(el, "bot-chat-error")).toHaveLength(0);
    expect(el.textContent!.split(/didn.t send/i).length - 1).toBe(1);
  });

  test("the working dots show only while its run is live", () => {
    expect(byTest(draw({ reach: "working" }), "bot-chat-working")).toHaveLength(1);
    act(() => root?.unmount());
    expect(byTest(draw(), "bot-chat-working")).toHaveLength(0);
  });

  test("empty and not-set-up states; the composer is off when it can't get messages", () => {
    expect(draw({ entries: [] }).textContent).toContain("Message Helper Bot. It gets your message right away.");
    act(() => root?.unmount());
    const off = mount(createElement(BotChatView, { view: view({ reach: "unreachable" as BotReach }), face: () => null, onOpenPanel: () => {}, onSetUp: () => {}, now: NOW }));
    expect(off.textContent).toContain("Helper Bot isn't set up to get messages yet.");
    expect(byTest(off, "bot-chat-setup")).toHaveLength(1);
    expect(off.querySelector("textarea")?.hasAttribute("disabled") || off.querySelector("textarea")?.getAttribute("aria-disabled") === "true" || off.querySelector("textarea")?.readOnly).toBe(true);
  });

  test("no urgent toggle, no paperclip, no tapbacks, no edit or unsend", () => {
    const el = draw();
    expect(el.textContent).not.toMatch(/urgent/i);
    expect(byTest(el, "tex-picture")).toHaveLength(0);
    expect(el.querySelector("textarea")?.getAttribute("placeholder")).toBe("Message Helper Bot");
    // Hovering a row shows its bar; it carries Reply and Copy only.
    const rows = Array.from(byTestStart(el, "tex-row-"));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      act(() => {
        row.dispatchEvent(new Event("pointerenter"));
        row.dispatchEvent(new Event("mouseenter"));
      });
    }
    expect(byTestStart(el, "tex-bar-").length).toBeGreaterThan(0);
    expect(byTestStart(el, "tex-reply-").length).toBeGreaterThan(0);
    expect(byTestStart(el, "tex-tapback-")).toHaveLength(0);
    expect(byTestStart(el, "tex-edit-")).toHaveLength(0);
    expect(byTestStart(el, "tex-unsend-")).toHaveLength(0);
  });
});

/** A note store in memory with versions, as the gateway's conditional writes behave. */
function memoryNotes(start: Record<string, string>) {
  const notes = new Map(Object.entries(start));
  const versions = new Map([...notes.keys()].map((path) => [path, 1]));
  const calls: string[] = [];
  const io: ChatNoteIO = {
    read: async (path) => {
      calls.push(`read ${path}`);
      const text = notes.get(path);
      // As the control plane answers a note that is not there.
      if (text === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
      return { text, etag: `v${versions.get(path)}` };
    },
    write: async (path, text, etag) => {
      calls.push(`write ${path} ${etag}`);
      if (etag !== `v${versions.get(path)}`) throw new Error("conflict");
      notes.set(path, text);
      versions.set(path, (versions.get(path) ?? 0) + 1);
    },
    create: async (path, text) => {
      calls.push(`create ${path}`);
      if (notes.has(path)) throw new Error("exists");
      notes.set(path, text);
      versions.set(path, 1);
    },
  };
  return { notes, calls, io };
}

function Probe({ input, out }: { input: BotChatInput; out: { view: BotChatViewModel | null } }) {
  out.view = useBotChat(input);
  return null;
}

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => await Promise.resolve());
};

describe("useBotChat", () => {
  const PATH = "bots/helper-bot/mail/demo.md";
  const base = (io: ChatNoteIO, chat: BotChatInput["run"]["chat"], exists = true): BotChatInput => ({
    slug: "helper-bot", name: "Helper Bot", signs: ["helper-bot"], me: "@demo", path: PATH, exists, reach: "online", lastRunAt: null, io, run: { chat },
  });

  test("a send asks the ticket first, then saves one ask line signed with the ticket, with the version read", async () => {
    const store = memoryNotes({ [PATH]: NOTE });
    const order: string[] = [];
    const chat = async (bot: string) => {
      order.push(`ticket ${bot}`);
      store.calls.push("ticket");
      return { sender: "@demo", at: "2026-12-20T05:10:00.000Z", path: PATH };
    };
    const out: { view: BotChatViewModel | null } = { view: null };
    mount(createElement(Probe, { input: base(store.io, chat), out }));
    await flush();
    store.calls.length = 0;
    await act(async () => out.view!.send("deploy now", null));
    await flush();
    expect(store.calls.slice(0, 3)).toEqual(["ticket", `read ${PATH}`, `write ${PATH} v1`]);
    const events = parseMail(store.notes.get(PATH)!).events;
    expect(events[events.length - 1]).toMatchObject({ from: "@demo", to: "helper-bot", at: "2026-12-20T05:10:00.000Z", mailKind: "ask", text: "deploy now" });
    expect(out.view!.pending).toBeNull();
  });

  test("a refused ticket writes nothing and shows the failed line", async () => {
    const store = memoryNotes({ [PATH]: NOTE });
    const out: { view: BotChatViewModel | null } = { view: null };
    mount(createElement(Probe, { input: base(store.io, async () => ({ error: "Chat is unavailable here." })), out }));
    await flush();
    await act(async () => out.view!.send("deploy now", null));
    await flush();
    expect(store.notes.get(PATH)).toBe(NOTE);
    expect(out.view!.pending).toMatchObject({ failed: true, text: "deploy now" });
    expect(out.view!.error).toBe("Chat is unavailable here.");
  });

  test("a ticket for another note is refused rather than written somewhere else", async () => {
    const store = memoryNotes({ [PATH]: NOTE });
    const out: { view: BotChatViewModel | null } = { view: null };
    mount(createElement(Probe, { input: base(store.io, async () => ({ sender: "@demo", at: "2026-12-20T05:10:00.000Z", path: "bots/other/mail/demo.md" })), out }));
    await flush();
    await act(async () => out.view!.send("deploy now", null));
    await flush();
    expect(store.calls.some((call) => call.startsWith("write") || call.startsWith("create"))).toBe(false);
    expect(out.view!.pending?.failed).toBe(true);
  });

  test("a first message starts the note", async () => {
    const store = memoryNotes({});
    const out: { view: BotChatViewModel | null } = { view: null };
    mount(createElement(Probe, { input: base(store.io, async () => ({ sender: "@demo", at: "2026-12-20T05:10:00.000Z", path: PATH }), false), out }));
    await flush();
    expect(out.view!.phase).toBe("listed");
    await act(async () => out.view!.send("hello", null));
    await flush();
    expect(store.calls).toContain(`create ${PATH}`);
    expect(store.notes.get(PATH)!.startsWith("# Mail with Helper Bot\n")).toBe(true);
    expect(out.view!.entries).toHaveLength(1);
  });

  test("a note the notes list lacks is still read: its messages show, and a send is saved with the version read", async () => {
    const store = memoryNotes({ [PATH]: NOTE });
    const out: { view: BotChatViewModel | null } = { view: null };
    mount(createElement(Probe, { input: base(store.io, async () => ({ sender: "@demo", at: "2026-12-20T05:10:00.000Z", path: PATH }), false), out }));
    await flush();
    expect(store.calls).toContain("read " + PATH);
    expect(out.view!.entries.length).toBeGreaterThan(0);
    expect(JSON.stringify(out.view!.entries)).toContain("Green on main.");
    await act(async () => out.view!.send("deploy now", null));
    await flush();
    expect(store.calls).toContain("write " + PATH + " v1");
    expect(store.calls.some((call) => call.startsWith("create"))).toBe(false);
    const events = parseMail(store.notes.get(PATH)!).events;
    expect(events).toHaveLength(5);
    expect(events[events.length - 1]).toMatchObject({ from: "@demo", text: "deploy now" });
  });

  test("a note the server says is not there is an empty chat, and a first message starts it", async () => {
    const store = memoryNotes({});
    const out: { view: BotChatViewModel | null } = { view: null };
    mount(createElement(Probe, { input: base(store.io, async () => ({ sender: "@demo", at: "2026-12-20T05:10:00.000Z", path: PATH })), out }));
    await flush();
    expect(out.view!.phase).toBe("listed");
    expect(out.view!.entries).toHaveLength(0);
    await act(async () => out.view!.send("hello", null));
    await flush();
    expect(store.calls).toContain("create " + PATH);
    expect(out.view!.entries).toHaveLength(1);
  });

  test("a read that fails for any other reason on send never starts a new note, even when the notes list lacks it", async () => {
    const store = memoryNotes({ [PATH]: NOTE });
    const failing: ChatNoteIO = { ...store.io, read: async () => { throw new TypeError("Network request failed"); } };
    const out: { view: BotChatViewModel | null } = { view: null };
    mount(createElement(Probe, { input: base(failing, async () => ({ sender: "@demo", at: "2026-12-20T05:10:00.000Z", path: PATH }), false), out }));
    await flush();
    await act(async () => out.view!.send("hello", null));
    await flush();
    expect(store.notes.get(PATH)).toBe(NOTE);
    expect(store.calls.some((call) => call.startsWith("create") || call.startsWith("write"))).toBe(false);
    expect(out.view!.pending?.failed).toBe(true);
  });

  test("a read that fails on an existing note is a failed send, never a new note over it", async () => {
    const store = memoryNotes({ [PATH]: NOTE });
    const failing: ChatNoteIO = { ...store.io, read: async () => { throw new Error("offline"); } };
    const out: { view: BotChatViewModel | null } = { view: null };
    mount(createElement(Probe, { input: base(failing, async () => ({ sender: "@demo", at: "2026-12-20T05:10:00.000Z", path: PATH })), out }));
    await flush();
    await act(async () => out.view!.send("hello", null));
    await flush();
    expect(store.notes.get(PATH)).toBe(NOTE);
    expect(store.calls.some((call) => call.startsWith("create"))).toBe(false);
    expect(out.view!.pending?.failed).toBe(true);
  });

  describe("pictures (Dev, 2026-12-20: \"make sure i can add images as well\")", () => {
    const ticket = async () => ({ sender: "@demo", at: "2026-12-20T05:10:00.000Z", path: PATH });
    const picture = () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" });

    test("a picture is kept first, then the line embeds it after the words, and the log draws it", async () => {
      const store = memoryNotes({ [PATH]: NOTE });
      const kept: number[] = [];
      const pictures = {
        store: async (blob: Blob) => {
          kept.push(blob.size);
          store.calls.push("keep picture");
          return { leaf: "paste-0123456789abcdef.jpg" };
        },
        read: async (leaf: string) => `data:image/jpeg;base64,${leaf}`,
      };
      const out: { view: BotChatViewModel | null } = { view: null };
      mount(createElement(Probe, { input: { ...base(store.io, async () => { store.calls.push("ticket"); return ticket(); }), pictures }, out }));
      await flush();
      expect(out.view!.canAttach).toBe(true);
      store.calls.length = 0;
      await act(async () => out.view!.send("what is this?", null, [picture()]));
      await flush();
      // Never a line naming a picture that isn't kept.
      expect(store.calls.slice(0, 2)).toEqual(["keep picture", "ticket"]);
      const events = parseMail(store.notes.get(PATH)!).events;
      expect(events[events.length - 1]).toMatchObject({ from: "@demo", text: "what is this?\n![[paste-0123456789abcdef.jpg]]" });
      const last = out.view!.entries[out.view!.entries.length - 1]!;
      expect(last).toMatchObject({ kind: "row", row: { kind: "picture", text: "what is this?", pics: ["paste-0123456789abcdef.jpg"] } });
      // Read through the chat's own note, once, then drawn from what came back.
      expect(out.view!.pictureUrl!("paste-0123456789abcdef.jpg")).toBeNull();
      await flush();
      expect(out.view!.pictureUrl!("paste-0123456789abcdef.jpg")).toBe("data:image/jpeg;base64,paste-0123456789abcdef.jpg");
    });

    test("a picture that can't be kept sends nothing and says why; a retry keeps it once and sends", async () => {
      const store = memoryNotes({ [PATH]: NOTE });
      let tries = 0;
      const pictures = {
        store: async () => (++tries === 1 ? { error: "That picture didn't save. Try again." } : { leaf: "paste-fedcba9876543210.jpg" }),
        read: async () => null,
      };
      const out: { view: BotChatViewModel | null } = { view: null };
      mount(createElement(Probe, { input: { ...base(store.io, ticket), pictures }, out }));
      await flush();
      await act(async () => out.view!.send("", null, [picture()]));
      await flush();
      expect(store.notes.get(PATH)).toBe(NOTE);
      expect(out.view!.error).toBe("That picture didn't save. Try again.");
      expect(out.view!.pending?.failed).toBe(true);
      await act(async () => out.view!.retry());
      await flush();
      expect(tries).toBe(2);
      const events = parseMail(store.notes.get(PATH)!).events;
      expect(events[events.length - 1]).toMatchObject({ text: "![[paste-fedcba9876543210.jpg]]" });
      expect(out.view!.pending).toBeNull();
    });

    test("without a way to keep pictures there is no attach key", async () => {
      const store = memoryNotes({ [PATH]: NOTE });
      const out: { view: BotChatViewModel | null } = { view: null };
      mount(createElement(Probe, { input: base(store.io, ticket), out }));
      await flush();
      expect(out.view!.canAttach).toBe(false);
    });
  });
});
