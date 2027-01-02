/**
 * AGENT MAIL OVER THE GATEWAY: what its answers become, what each action sends, and how the socket comes back.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import type { GrantRefresh } from "../../features/agent/consoleGrantCache";
import { MailStore } from "../../../../packages/mail/screens/app/data/store";
import type { MailFrame } from "../../../../packages/mail/screens/app/data/types";
import { filesIn, seatNoteOf, statusOf } from "../../../../packages/mail/screens/app/live/botFiles";
import { liveApi, STALLED_MS } from "../../../../packages/mail/screens/app/live/liveApi";
import type { ListNote } from "../../features/console/files/listBlock/model";
import { headingOf, workspaceOf } from "../../../../packages/mail/screens/app/live/pageLink";
import { frameOf, liveMail, SPREAD_MS } from "../../../../packages/mail/screens/app/live/liveSocket";
import { savedFor } from "../../../../packages/mail/screens/app/live/savedPort";
import { endSession } from "../../features/offline/epoch";
import { forgetSavedMail, forgetSavedMailExcept, forgetSavedMailOf } from "../../features/offline/savedMail";
import type { MailParty } from "../../../../packages/mail/screens/app/data/types";
import { lookedWords } from "../../../../packages/mail/screens/app/data/looked";
import { newChatWith, timeOf, Wire } from "../../../../packages/mail/screens/app/live/wire";

const AT = Date.UTC(2026, 5, 16, 15, 52);
const ada = { id: "ada", name: "Ada", seat: "", kind: "person" };
const adaSeat = { id: "pos-1", name: "Ada", seat: "Harbor lead", kind: "person" };
const marlow = { id: "pos-3", name: "Marlow", seat: "Shipwright lead", kind: "bot" };
const empty = { id: "pos-9", name: null, seat: "Net mender", kind: "bot" };
const base = { me: ["ada", "pos-1"], people: { ada, "pos-1": adaSeat, "pos-3": marlow, "pos-9": empty }, next: null };
const chats = {
  ...base,
  chats: [
    { chat: "pos-1--pos-3", with: [adaSeat, marlow], section: "directs", last_at: AT, waiting: "you", waiting_on: "pos-1", overdue: true, unread: true, unread_count: 4 },
    { chat: "pos-1--pos-9", with: [empty], section: "others", last_at: AT, waiting: "other", unread: false },
    { chat: "broken", with: [], section: "others", last_at: "never" },
  ],
};
const row = { thread: "n1:t_1", topic: "Which timber?", state: "waiting", waiting_on: "pos-1", since: AT, last_at: AT, last_from: "pos-3", excerpt: "Larch or oak?", count: 2, unread: true };

describe("reading the gateway's answers", () => {
  test("a reader who holds a seat is one id everywhere, so their own messages and asks are theirs", async () => {
    const wire = new Wire("@ada");
    const mine = { ...chats, me: ["@ada", "ada", "pos-1"] };
    const read = wire.chats(mine);
    expect(read.chats.map((each) => each.with.map((party) => party.name))).toEqual([["Marlow"], ["Net mender"]]);
    expect(read.chats.map((each) => each.unread_count)).toEqual([4, undefined]);
    expect(read.chats[0]).toMatchObject({ waiting_on: "@ada", waiting_on_you: true, last_at: new Date(AT).toISOString() });
    const one = wire.one({ ...mine, thread: { ...row, chat: "pos-1--pos-3", note: "inbox/mail/a.md", may_close: true }, messages: [{ message: "m1", at: AT, from: "pos-1", to: "pos-3", kind: "ack", text: "Yes" }, { message: "m0", at: AT - 1 }] });
    expect(one.thread).toMatchObject({ waiting_on: "@ada", last_from: "pos-3", may_close: true });
    expect(one.messages).toEqual([expect.objectContaining({ message: "m1", from: "@ada", kind: "ack" })]);
  });

  test("an empty seat goes by its title, and a row missing what it needs is left out", () => {
    const read = new Wire("ada").chats(chats);
    expect(read.chats).toHaveLength(2);
    expect(read.chats[1]!.with[0]).toEqual({ id: "pos-9", name: "Net mender", seat: "", kind: "bot" });
  });

  test("a full project request survives a shortened topic without granting approval rights", () => {
    const body = "May we enable mobile uploads for the entire team?";
    const you = [{ ask: "a1", key: "assignee", note: "projects/mobile/about.md", source: "comment", waiting_on: "@ada", since: AT, topic: "Mobile: May we…", interaction: { id: "a1", body, expects: "approval" } }];
    const read = new Wire("ada").asks({ ...chats, you, directs: [], team: [], counts: { you: 1, directs: 0, team: 0 } });
    expect(read.you[0]).toMatchObject({ by: "assignee", settles: true, interaction: { body, expects: "approval" } });
    expect(read.you[0]!.approval).not.toBe(true);
  });

  test("an ask says whether the assistant has looked at it, and nothing where the answer doesn't", () => {
    const ask = { note: "team/logbook.md", thread: null, chat: null, source: "comment", topic: "", from: null, waiting_on: "@ada", since: AT, due_at: null, overdue: false };
    const you = [{ ...ask, ask: "a1", looked: null }, { ...ask, ask: "a2", looked: { by: "pip", name: "Pip", at: AT, why: "it moves the opening day" } }, { ...ask, ask: "a3", looked: { by: "pip", name: "Pip", at: AT, why: null } }, { ...ask, ask: "a4" }];
    const read = new Wire("ada").asks({ ...chats, you, directs: [], team: [], counts: { you: 4, directs: 0, team: 0 } });
    expect(read.you.map(lookedWords)).toEqual([{ words: "Assistant hasn’t looked yet", why: null }, { words: "Left for you by Pip", why: "it moves the opening day" }, { words: "Left for you by Pip", why: null }, null]);
  });

  test("a direct report there is no mail with yet is a row that opens an empty chat and can be written to", async () => {
    const wire = new Wire("ada");
    const none = { ...chats.chats[0]!, chat: "pos-1--pos-9", with: [chats.chats[1]!.with[0]], section: "directs", last_at: null, waiting: null, waiting_on: null };
    const [row] = wire.chats({ ...chats, chats: [none] }).chats;
    expect(row).toMatchObject({ chat: newChatWith("pos-9"), section: "directs", last_at: "", waiting_on_you: false });
    const sent: Record<string, unknown>[] = [];
    const api = liveApi(async (body) => (sent.push(body), { status: 200, body: { ok: true, thread: "n1:t_1", chat: "pos-1--pos-9", at: AT } }), wire);
    expect((await api.threads(row!.chat)).threads).toEqual([]);
    await api.start({ chat: row!.chat, topic: "Hello", text: "Hi" });
    expect(sent).toEqual([{ start: { to: "pos-9", topic: "Hello", text: "Hi" } }]);
    // Any other row still needs its time.
    expect(wire.chats({ ...chats, chats: [{ ...none, section: "others" }] }).chats).toEqual([]);
  });

  test("a chat kept on a note has its title, and an app is told from a bot", () => {
    const claude = { id: "claude", name: "claude", seat: "", kind: "app" };
    const read = new Wire("ada").chats({ ...base, chats: [{ ...chats.chats[0]!, title: "Slipway plan", with: [marlow, claude] }, chats.chats[1]] });
    expect(read.chats.map((each) => [each.title, each.with.map((party) => party.kind)])).toEqual([["Slipway plan", ["bot", "app"]], [null, ["bot"]]]);
  });

  test("a chat's other side comes from the read, else from its key less the reader", () => {
    const wire = new Wire("ada");
    wire.asks({ ...base, you: [], directs: [], team: [], counts: { you: 0, directs: 0, team: 0 } });
    expect(wire.sides("pos-1--pos-3", { "pos-3": marlow as never }).map((each) => each.name)).toEqual(["Marlow"]);
    wire.chats(chats);
    expect(wire.sides("pos-1--pos-3", {}).map((each) => each.name)).toEqual(["Marlow"]);
    expect(wire.chatOf("pos-3")).toBe("pos-1--pos-3");
    expect(wire.chatOf("nobody")).toBeNull();
  });

  test("an ask on a page has no thread and keeps the page it is on; one with neither is left out", () => {
    const ask = { from: "pos-3", waiting_on: "ada", topic: "The logbook", since: AT, overdue: false, source: "comment" };
    const you = [{ ...ask, ask: "a1", key: null, thread: "n1:t_1", chat: "pos-1--pos-3", note: null }, { ...ask, key: "k1", thread: null, chat: null, note: "team/logbook.md" }, { ...ask, ask: "a3", thread: null, chat: null }];
    const read = new Wire("ada").asks({ ...base, you, directs: [], team: [], counts: { you: 2, directs: 0, team: 0 } });
    expect(read.you.map(({ ask: id, thread, note }) => [id, thread, note])).toEqual([["a1", "n1:t_1", null], ["k1", null, "team/logbook.md"]]);
  });

  test("an ask, a hit and a thread say who they are with, whatever the chat's key; an older answer still reads", () => {
    const sides = [{ id: "ada", name: "Ada", kind: "person" }, { id: "pos-3", name: "Marlow", seat: "Shipwright", kind: "bot" }];
    const chat = "doc-1234";
    const wire = new Wire("ada");
    const ask = { ask: "a1", from: "pos-3", waiting_on: "ada", topic: "Deck", since: AT, thread: "n1:t_1", chat, title: null, with: sides };
    const read = wire.asks({ ...base, you: [ask, { ...ask, ask: "a2", thread: null, chat: null, note: "team/logbook.md", with: [] }], directs: [], team: [], counts: { you: 2, directs: 0, team: 0 } });
    expect(read.you.map((each) => each.with?.map((party) => party.name))).toEqual([["Marlow"], undefined]);
    expect(wire.sides(chat, {}).map((each) => each.name)).toEqual(["Marlow"]);
    const hit = { thread: "n1:t_1", chat, message: "m1", at: AT, from: "pos-3", topic: "Deck", snippet: "Larch" };
    const { hits } = wire.search({ ...base, found: [], hits: [{ ...hit, title: "Harbor plan", with: sides }, { ...hit, message: "m2" }] });
    expect(hits.map((each) => [each.title, each.with?.length])).toEqual([["Harbor plan", 1], [null, undefined]]);
    expect(wire.one({ ...base, thread: { ...row, chat, title: "Harbor plan", with: sides }, messages: [] }).thread).toMatchObject({ title: "Harbor plan", with: [{ name: "Marlow" }] });
  });

  test("something that is no answer is a failed read, never an empty mailbox", () => {
    const wire = new Wire("ada");
    for (const bad of [null, "no", [], {}, { chats: "x" }]) expect(() => wire.chats(bad)).toThrow();
    expect(() => wire.asks({ you: [] })).toThrow();
    expect(() => wire.one({ thread: row, messages: [] })).toThrow();
  });

  test("times are read from milliseconds or words, and nonsense is none", () => {
    expect(timeOf(AT)).toBe(new Date(AT).toISOString());
    expect([timeOf("soon"), timeOf(null), timeOf(NaN), timeOf(1e30)]).toEqual([null, null, null, null]);
  });
});

describe("asking the gateway", () => {
  const sent: Record<string, unknown>[] = [];
  let answer: { status: number; body: unknown } | null;
  const api = () => liveApi(async (body) => (sent.push(body), answer), new Wire("ada"));
  beforeEach(() => void (sent.length = 0));

  test("a read that stalls is asked once more beside it, and whichever answers first is the answer", async () => {
    jest.useFakeTimers();
    try {
      const page = { status: 200, body: { ...base, chats: [], next: null } };
      let asked = 0;
      const hung = liveApi(() => ((asked += 1) === 1 ? new Promise(() => {}) : Promise.resolve(page)), new Wire("ada"));
      const read = hung.chats("inbox");
      await jest.advanceTimersByTimeAsync(STALLED_MS - 1);
      expect(asked).toBe(1);
      await jest.advanceTimersByTimeAsync(1);
      expect((await read).chats).toEqual([]);
      // One answered in time is asked once; a slow one still wins if it lands first.
      asked = 0;
      const slow = liveApi(() => ((asked += 1) === 1 ? new Promise((done) => setTimeout(() => done(page), STALLED_MS + 100)) : new Promise(() => {})), new Wire("ada"));
      const late = slow.chats("inbox");
      await jest.advanceTimersByTimeAsync(STALLED_MS + 100);
      expect((await late).chats).toEqual([]);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(asked).toBe(2);
      asked = 0;
      await liveApi(async () => ((asked += 1), page), new Wire("ada")).chats("inbox");
      await jest.advanceTimersByTimeAsync(60_000);
      expect(asked).toBe(1);
      // What is written is never asked twice.
      asked = 0;
      void liveApi(() => ((asked += 1), new Promise(() => {})), new Wire("ada")).reply({ thread: "n1:t1", text: "Yes" });
      await jest.advanceTimersByTimeAsync(60_000);
      expect(asked).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });
  test("a read that gets no answer, or a server in trouble, is asked again, twice at most; a refusal and a send are not", async () => {
    jest.useFakeTimers();
    try {
      for (const first of [null, { status: 503, body: null }]) {
        const answers = [first, { status: 200, body: { ...chats, threads: [], closed_count: 0 } }];
        let asked = 0;
        const read = liveApi(async () => answers[asked++]!, new Wire("ada")).threads("c");
        await jest.advanceTimersByTimeAsync(2_000);
        expect((await read).threads).toEqual([]);
        expect(asked).toBe(2);
      }
      let asked = 0;
      const down = liveApi(async () => ((asked += 1), null), new Wire("ada"));
      const failed = expect(down.threads("c")).rejects.toThrow("unanswered");
      await jest.advanceTimersByTimeAsync(60_000);
      await failed;
      expect(asked).toBe(3);
      expect(await down.reply({ thread: "n1:t_1", text: "Yes" })).toMatchObject({ ok: false });
      expect(asked).toBe(4);
      const refused = liveApi(async () => ((asked += 1), { status: 403, body: null }), new Wire("ada"));
      await expect(refused.threads("c")).rejects.toThrow("403");
      expect(asked).toBe(5);
    } finally {
      jest.useRealTimers();
    }
  });
  test("several chats are one read; one not found is left out, and an older server's refusal leaves them all out", async () => {
    answer = { status: 200, body: { chats: [{ chat: "c", threads: [], closed_count: 2, next: "n" }, { chat: "d", found: false }], people: {}, me: ["ada"] } };
    expect(await api().several(["c", "d"])).toEqual({ c: expect.objectContaining({ threads: [], closed_count: 2, next: "n" }) });
    expect(sent).toEqual([{ ask: "threads", chats: ["c", "d"] }]);
    answer = { status: 400, body: { error: "invalid_request" } };
    expect(await api().several(["c"])).toEqual({});
    answer = { status: 403, body: null };
    await expect(api().several(["c"])).rejects.toThrow("403");
  });
  test("each read and action has the shape the four parts agreed", async () => {
    answer = { status: 200, body: { ...chats, threads: [], closed_count: 0, hits: [], found: [ada, marlow], ok: true, thread: "n1:t_1", chat: "c", at: AT } };
    const mail = api();
    await mail.chats("team", "n2");
    await mail.threads("c", { closed: true });
    expect((await mail.search(" oak ")).found.map((each) => each.name)).toEqual(["Marlow"]);
    await mail.seen("n1:t_1", new Date(AT).toISOString());
    expect(await mail.unread("n1:t_1")).toBeNull();
    expect(await mail.mute({ chat: "c", thread: "n1:t_1" }, true)).toBeNull();
    expect(await mail.mute({ chat: newChatWith("pos-3") }, false)).toBeNull();
    expect(await mail.start({ chat: "c", topic: "Oars", text: "Two?" })).toMatchObject({ ok: true, thread: "n1:t_1" });
    await mail.start({ chat: newChatWith("pos-3"), topic: "Oars", text: "Two?" });
    await mail.reply({ thread: "n1:t_1", text: "Yes" });
    expect(await mail.close("n1:t_1")).toBeNull();
    expect(await mail.hand({ thread: "n1:t_1", chat: newChatWith("pos-3"), name: "Marlow" })).not.toHaveProperty("open");
    answer = { ...answer, body: { ...(answer.body as object), open: true } };
    expect(await mail.hand({ thread: "n1:t_1", chat: "c", name: "Marlow" })).toMatchObject({ ok: true, open: true });
    // Saved, and the server can't say where: it is handed over all the same.
    answer = { status: 200, body: { ok: true, thread: null, chat: null, at: AT } };
    expect(await mail.hand({ thread: "n1:t_1", chat: "c", name: "Marlow" })).toEqual({ ok: true, chat: null });
    sent.pop();
    expect(sent).toEqual([
      { ask: "chats", view: "team", next: "n2" },
      { ask: "threads", chat: "c", closed: true },
      { ask: "search", q: "oak" },
      { seen: "n1:t_1", at: AT },
      { seen: "n1:t_1", unread: true },
      { mute: { thread: "n1:t_1", on: true } },
      { mute: { chat: "pos-3", on: false } },
      { start: { chat: "c", topic: "Oars", text: "Two?" } },
      { start: { to: "pos-3", topic: "Oars", text: "Two?" } },
      { reply: { thread: "n1:t_1", text: "Yes" } },
      { close: "n1:t_1" },
      { hand: { thread: "n1:t_1", to: "pos-3", name: "Marlow" } },
      { hand: { thread: "n1:t_1", chat: "c", name: "Marlow" } },
    ]);
  });

  test("asks settled from the list: what each came to, and the gateway's own words where nothing was", async () => {
    answer = { status: 200, body: { ok: true, results: [{ ask: "ob-1", outcome: "closed", ref: "ob-1", told: true }, { ask: "ob-2", outcome: "refused", told: false, problem: "This one needs a decision." }, { outcome: "closed" }] } };
    expect(await api().closeAsks(["ob-1", "ob-2"], "Old")).toEqual({
      ok: true,
      results: [
        { ask: "ob-1", outcome: "closed", ref: "ob-1", told: true, problem: null },
        { ask: "ob-2", outcome: "refused", ref: null, told: false, problem: "This one needs a decision." },
      ],
    });
    await api().answerAsk("ob-1", "Yes");
    expect(sent).toEqual([{ closeAsks: { asks: ["ob-1", "ob-2"], reason: "Old" } }, { answerAsk: { ask: "ob-1", text: "Yes" } }]);
    answer = { status: 403, body: { problem: "You can read this note but not change it." } };
    expect(await api().closeAsks(["ob-1"], "Old")).toEqual({ ok: false, problem: "You can read this note but not change it." });
    answer = null;
    expect(await api().closeAsks(["ob-1"], "Old")).toEqual({ ok: false, problem: "That didn’t close. Try again in a moment." });
  });

  test("a chat with nobody yet has no threads, and nothing is asked", async () => {
    expect(await api().threads(newChatWith("pos-3"))).toMatchObject({ threads: [], closed_count: 0 });
    expect(sent).toEqual([]);
  });

  test("a refusal says why, a read that is not served fails, and no answer is never a send", async () => {
    answer = { status: 422, body: { problem: "Give it a subject." } };
    expect(await api().start({ chat: "c", topic: "", text: "x" })).toEqual({ ok: false, problem: "Give it a subject." });
    expect(await api().close("n1:t_1")).toBe("Give it a subject.");
    await expect(api().chats("inbox")).rejects.toThrow();
    answer = { status: 503, body: { ok: true, thread: "t", chat: "c" } };
    expect((await api().reply({ thread: "t", text: "x" })).ok).toBe(false);
    answer = null;
    expect((await api().reply({ thread: "t", text: "x" })).ok).toBe(false);
  });

  test("a send that got no answer may have gone, so it is not called unsent; one turned away is", async () => {
    const unsure = "We can’t tell if that sent. Check the thread before you try again.";
    for (const none of [null, { status: 503, body: { problem: "Busy." } }]) {
      answer = none;
      expect(await api().reply({ thread: "t", text: "x" })).toMatchObject({ ok: false, problem: unsure, lost: true });
      expect(await api().start({ chat: "c", topic: "Oars", text: "x" })).toMatchObject({ ok: false, problem: unsure });
      expect(await api().answerAsk("ob-1", "Yes")).toEqual({ ok: false, problem: unsure });
    }
    // A close can simply be done again, so it keeps the server's own words.
    expect(await api().close("t")).toBe("Busy.");
    answer = { status: 403, body: null };
    expect(await api().reply({ thread: "t", text: "x" })).toEqual({ ok: false, problem: "Couldn’t send. Try again in a moment." });
  });
});

describe("the live socket", () => {
  class Socket {
    static all: Socket[] = [];
    readyState = 1;
    sent: string[] = [];
    onopen: ((event: unknown) => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    closed = false;
    constructor(readonly url: string, readonly protocols: string[]) {
      Socket.all.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.closed = true;
    }
  }
  const refreshes: GrantRefresh[] = [];
  const heard: MailFrame[] = [];
  const start = (ticket: (token: string) => Promise<string> = async () => "once") =>
    liveMail({ gatewayOrigin: "https://gateway.test", token: async (refresh) => (refreshes.push(refresh), "secret-token"), ticket, open: (url, protocols) => new Socket(url, protocols) })((frame) => void heard.push(frame));
  const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
  beforeEach(() => {
    jest.useFakeTimers();
    Socket.all = [];
    refreshes.length = 0;
    heard.length = 0;
  });
  afterEach(() => void jest.useRealTimers());

  test("it opens with a one-use ticket and never the token, then watches", async () => {
    const stop = start();
    await tick();
    const socket = Socket.all[0]!;
    expect(socket.url).toBe("wss://gateway.test/presence/mail");
    expect(JSON.stringify([socket.url, socket.protocols])).not.toContain("secret-token");
    socket.onopen!({});
    expect(socket.sent).toEqual(['{"t":"watch"}']);
    expect(heard).toEqual([]);
    stop();
    expect(socket.closed).toBe(true);
  });

  test("lists asked for before the page opened are asked for again as soon as this is up", async () => {
    const stop = liveMail({ gatewayOrigin: "https://gateway.test", token: async () => "secret-token", ticket: async () => "once", askedEarlier: () => true, open: (url, protocols) => new Socket(url, protocols) })((frame) => void heard.push(frame));
    await tick();
    Socket.all[0]!.onopen!({});
    expect(heard).toEqual([{ t: "back" }]);
    stop();
  });

  test("a grant to check again reconnects at once, and what was missed is asked for", async () => {
    const stop = start();
    await tick();
    Socket.all[0]!.onopen!({});
    Socket.all[0]!.onclose!({ code: 4001 });
    await tick();
    expect(Socket.all).toHaveLength(2);
    Socket.all[1]!.onopen!({});
    // Not at once: every page is back at the same moment after a deploy, so each asks at its own.
    expect(heard).toEqual([]);
    await tick(SPREAD_MS);
    expect(heard).toEqual([{ t: "back" }]);
    stop();
  });

  test("dropped, the page asks for itself until it is up again; stopped, nothing reconnects", async () => {
    const stop = start();
    await tick();
    Socket.all[0]!.onclose!({ code: 1006 });
    expect(heard).toEqual([{ t: "not_served" }]);
    await tick(500);
    expect(refreshes).toEqual([false, false]);
    Socket.all[1]!.onopen!({});
    await tick(SPREAD_MS);
    expect(heard[1]).toEqual({ t: "back" });
    stop();
    Socket.all[1]!.onclose!({ code: 1000 });
    await tick(600_000);
    expect(Socket.all).toHaveLength(2);
  });

  test("a token refused at the ticket is named, so everyone holding it gets one replacement", async () => {
    const answers = [Promise.reject(Object.assign(new Error("refused"), { status: 401 })), Promise.resolve("once")];
    const stop = start(() => answers.shift()!);
    await tick();
    await tick(500);
    expect(refreshes).toEqual([false, { rejected: "secret-token" }]);
    expect(Socket.all).toHaveLength(1);
    stop();
  });

  test("out of access tokens for the hour, it waits for the limit to end and then the page reads again", async () => {
    let limited = true;
    const asked = jest.fn(async () => {
      if (limited) throw Object.assign(new Error("limited"), { data: { code: "RATE_LIMITED", retryAfterMs: 20 * 60_000 } });
      return "secret-token";
    });
    const stop = liveMail({ gatewayOrigin: "https://gateway.test", token: asked, ticket: async () => "once", open: (url, protocols) => new Socket(url, protocols) })((frame) => void heard.push(frame));
    await tick();
    expect(heard).toEqual([{ t: "not_served" }]);
    await tick(20 * 60_000);
    expect(asked).toHaveBeenCalledTimes(1);
    limited = false;
    await tick(5_000);
    expect(asked).toHaveBeenCalledTimes(2);
    Socket.all[0]!.onopen!({});
    await tick(SPREAD_MS);
    expect(heard[1]).toEqual({ t: "back" });
    stop();
  });

  test("where mail is not live it is asked again only after minutes", async () => {
    const stop = start();
    await tick();
    Socket.all[0]!.onopen!({});
    Socket.all[0]!.onmessage!({ data: '{"t":"not_served"}' });
    Socket.all[0]!.onclose!({ code: 4404 });
    await tick(60_000);
    expect(Socket.all).toHaveLength(1);
    await tick(300_000);
    expect(Socket.all).toHaveLength(2);
    stop();
  });

  test("a frame is read by its shape, and words in one go nowhere", () => {
    expect(frameOf(JSON.stringify({ t: "mail", chat: "c", thread: "t", at: AT, what: "message", text: "private" }))).toEqual({ t: "mail", chat: "c", thread: "t", at: new Date(AT).toISOString(), what: "message" });
    expect(frameOf('{"t":"asks","counts":{"you":1,"directs":2,"team":3}}')).toEqual({ t: "asks", counts: { you: 1, directs: 2, team: 3 } });
    for (const bad of ["", "null", "{", '{"t":"mail","chat":"c"}', '{"t":"asks","counts":{}}', '{"t":"pong"}', 4]) expect(frameOf(bad)).toBeNull();
  });

  test("the store polls while nothing is pushed, and stops once the socket is back", async () => {
    let hear: (frame: MailFrame) => void = () => {};
    let reads = 0;
    const api = liveApi(async (body) => (body.view === "inbox" && (reads += 1), { status: 200, body: { ...chats, you: [], directs: [], team: [], counts: { you: 0, directs: 0, team: 0 } } }), new Wire("ada"));
    const store = new MailStore(api, (ear) => ((hear = ear), () => {}), null, "ada");
    const stop = store.open();
    await tick();
    hear({ t: "not_served" });
    await tick(120_000);
    expect(reads).toBe(2);
    hear({ t: "back" });
    await tick(600_000);
    expect(reads).toBe(3);
    stop();
  });
});

describe("the saved copy", () => {
  const tab = new Map<string, string>();
  const storage = { getItem: (key: string) => tab.get(key) ?? null, setItem: (key: string, value: string) => void tab.set(key, value), removeItem: (key: string) => void tab.delete(key), key: (at: number) => [...tab.keys()][at] ?? null, get length() { return tab.size; } };
  const was = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  beforeEach(() => void Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage }));
  afterEach(() => {
    forgetSavedMail();
    if (was === undefined) delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
    else Object.defineProperty(globalThis, "sessionStorage", was);
  });
  const open = (workspace = "w1", scope: "private" | "team" = "private", me = "@ada", wire = new Wire(me)) => savedFor(workspace, scope, me, wire);
  const mail = () => ({ chats: { inbox: new Wire("ada").chats(chats).chats }, people: {} });
  /** A reload: this module's memory is gone and the tab's storage is not. */
  const reloaded = () => {
    const kept = [...tab];
    forgetSavedMail();
    for (const [key, value] of kept) tab.set(key, value);
  };

  test("is there after a reload, and says who each chat is with before any read has", () => {
    open().keep(mail());
    reloaded();
    const wire = new Wire("@ada");
    expect(open("w1", "private", "@ada", wire).read()).toEqual(mail());
    expect(wire.sides("pos-1--pos-3", {}).map((each) => each.name)).toEqual(["Marlow"]);
  });

  test("keeps which chat a note's mail is in, and a copy with a broken one is no copy", () => {
    const places = { "2-areas/shipwright.md": { chat: "pos-1--pos-3", with: [marlow] as MailParty[], note_id: "n1" } };
    open().keep({ ...mail(), places });
    reloaded();
    expect(open().read()?.places).toEqual(places);
    open().keep({ ...mail(), places: { "a.md": { chat: "pos-1--pos-3" } } } as never);
    expect(open().read()).toBeNull();
  });

  test("is one reader's, at one clearance, in one workspace", () => {
    open().keep(mail());
    for (const other of [open("w2"), open("w1", "team"), open("w1", "private", "@bram")]) expect(other.read()).toBeNull();
  });

  test("goes at sign-out, which a page still open can't undo, and with a workspace that is left", () => {
    const signedIn = open();
    signedIn.keep(mail());
    endSession();
    forgetSavedMail();
    signedIn.keep(mail());
    expect([open().read(), tab.size]).toEqual([null, 0]);
    for (const workspace of ["w1", "w2", "w3"]) open(workspace).keep(mail());
    forgetSavedMailOf("w1");
    forgetSavedMailExcept(["w3"]);
    expect(["w1", "w2", "w3"].map((workspace) => open(workspace).read() !== null)).toEqual([false, false, true]);
    expect(tab.size).toBe(1);
  });

  test("one that is not a copy this version can draw is none", () => {
    open().keep(mail());
    const key = [...tab.keys()][0]!;
    for (const bad of ["{", "7", "{}", '{"chats":{"inbox":[{}]},"people":{}}', '{"chats":{},"people":{},"asks":{"you":[]}}']) {
      forgetSavedMail();
      tab.set(key, bad);
      expect(open().read()).toBeNull();
    }
  });
});

test("a position's files are found by its number or its title, and a missing memory is none", () => {
  const notes: ListNote[] = [
    { path: "organization/positions/shipwright/about.md", updatedAt: 0, properties: { pos: "pos-3", title: "Shipwright lead" } },
    { path: "organization/positions/shipwright/MEMORY.md", updatedAt: 0, properties: {} },
    { path: "organization/positions/shipwright/lessons/about.md", updatedAt: 0, properties: { title: "Crew lead" } },
    { path: "bots/marlow/about.md", updatedAt: 0, properties: {} },
  ];
  const seat = seatNoteOf(marlow as never, notes);
  expect(seat).toBe("organization/positions/shipwright/about.md");
  expect(seatNoteOf({ id: "marlow", name: "Marlow", seat: "Shipwright lead", kind: "bot" }, notes)).toBe(seat);
  expect(seatNoteOf({ id: "x", name: "X", seat: "Crew lead", kind: "bot" }, notes)).toBeNull();
  expect(filesIn(seat!, notes)[1]!.path).toBe("organization/positions/shipwright/MEMORY.md");
  expect(filesIn("bots/marlow/about.md", notes)[1]!.path).toBeNull();
});

test("a bot's status is its pause first, then its runner, then its webhook", () => {
  const run = { state: "idle", health: { ok: true }, lastRunAt: null } as never;
  expect(statusOf(run, null, true)).toMatchObject({ words: "Paused" });
  expect(statusOf(run, null, false)).toEqual({ tone: "ok", words: "Answering" });
  expect(statusOf({ state: "idle", lastRunAt: null, health: { ok: false, why: "no sign-in", words: "" } } as never, null, false)).toEqual({ tone: "blocked", words: "No model sign-in" });
  expect(statusOf(null, null, false)).toBeNull();
});

test("a page link says which workspace it is in, and a page goes by its first heading", () => {
  expect(workspaceOf("/console/@harbor?note=a.md")).toBe("harbor");
  expect(workspaceOf("https://context.lc/console/Harbor/projects/a.md")).toBe("harbor");
  expect(workspaceOf("")).toBeNull();
  expect(headingOf("---\ntitle: x\n---\n\n# Slipway plan\n")).toBe("Slipway plan");
  expect(headingOf("Just words\n# Later")).toBeUndefined();
});
