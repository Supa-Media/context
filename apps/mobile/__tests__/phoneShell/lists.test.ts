import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MailStore } from "../../../../packages/mail/screens/app/data/store";
import type { AskRow, ChatRow, ChatsPage } from "../../../../packages/mail/screens/app/data/types";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { ME } from "../../../../packages/mail/screens/app/fake/people";
import { mailRead, phoneMailLines } from "../../../../packages/mail/screens/app/parts/PhoneMailList";
import type { TexTile } from "../../../../packages/mail/screens/app/parts/MailList";
import { noteMenuItems } from "../../features/console/phoneShell/PhoneNoteMenu";

const ALL = { finds: true, outlined: true, writable: true, canShare: true, pinned: false, archived: false };
const ids = (facts: Parameters<typeof noteMenuItems>[0]) => noteMenuItems(facts).map((item) => item.id);

describe("what ••• offers over an open note on the phone", () => {
  test("is the mock's seven, in its three groups", () => {
    const items = noteMenuItems(ALL);
    expect(items.map((item) => item.label)).toEqual(["Find in note", "Outline", "Share", "Pin to Home", "Move to", "Copy link", "Move to archive"]);
    expect(items.filter((item) => item.separatorBefore).map((item) => item.id)).toEqual(["pin", "archive"]);
  });
  test("somebody who can only read is offered nothing that changes the note", () => {
    expect(ids({ ...ALL, writable: false, canShare: false })).toEqual(["find", "outline", "pin"]);
  });
  test("a pinned note offers to unpin, and an archived one to come back", () => {
    expect(noteMenuItems({ ...ALL, pinned: true }).find((item) => item.id === "pin")?.label).toBe("Unpin from Home");
    expect(ids({ ...ALL, archived: true })).toContain("restore");
    expect(ids({ ...ALL, archived: true })).not.toContain("archive");
  });
  test("the app's editor, which cannot search itself yet, offers neither Find nor Outline", () => {
    expect(ids({ ...ALL, finds: false, outlined: false })[0]).toBe("share");
  });
  test("a group with nothing in it leaves no line behind", () => {
    const items = noteMenuItems({ finds: true, outlined: false, writable: false, canShare: false, pinned: null, archived: false });
    expect(items.map((item) => item.id)).toEqual(["find"]);
    expect(items.some((item) => item.separatorBefore)).toBe(false);
  });
});

const chat = (name: string, last_at: string): ChatRow => ({ chat: name, with: [], last_at }) as unknown as ChatRow;
const ask = (id: string, from: string | null): AskRow => ({ ask: id, chat: from }) as unknown as AskRow;
const draws = (lines: ReturnType<typeof phoneMailLines>) => lines.map((line) => (line.draw === "chat" ? `chat:${line.row.chat}` : line.draw === "ask" ? `ask:${line.ask.ask}` : line.draw === "head" ? line.words : line.draw));

/** Tex's own chat, with nothing waiting unless said. */
const TEX = { waiting: false } as unknown as TexTile;
const nothing = { asks: [], waiting: 0, tex: null, pins: [], rows: [] };

describe("the phone's Mail list", () => {
  const rows = [chat("old", "2026-12-20T10:00:00Z"), chat("new", "2026-12-24T10:00:00Z"), chat("never", "")];
  test("leads with what waits on the reader, then Tex, then the chats, newest first", () => {
    expect(draws(phoneMailLines({ asks: [ask("a", "elsewhere")], waiting: 1, tex: TEX, pins: [], rows }))).toEqual(["Waiting on you", "ask:a", "Chats", "tex", "chat:new", "chat:old"]);
  });
  test("Tex leads what waits, with anything it waits for a yes on, and is not said twice", () => {
    const asks = { ...TEX, waiting: true } as TexTile;
    expect(draws(phoneMailLines({ asks: [ask("a", "elsewhere")], waiting: 1, tex: asks, pins: [], rows }))).toEqual(["Waiting on you", "tex", "ask:a", "Chats", "chat:new", "chat:old"]);
    expect(draws(phoneMailLines({ ...nothing, tex: asks }))).toEqual(["Waiting on you", "tex", "Chats"]);
  });
  test("with nothing waiting there is no heading for it", () => {
    expect(draws(phoneMailLines({ asks: [], waiting: 0, tex: null, pins: [], rows }))).toEqual(["Chats", "chat:new", "chat:old"]);
  });
  test("a chat an ask already names is not said twice", () => {
    expect(draws(phoneMailLines({ asks: [ask("a", "new")], waiting: 1, tex: null, pins: [], rows }))).toEqual(["Waiting on you", "ask:a", "Chats", "chat:old"]);
  });
  test("more waiting than fit lead to the rest", () => {
    const many = ["a", "b", "c", "d", "e", "f"].map((id) => ask(id, null));
    const drawn = draws(phoneMailLines({ asks: many, waiting: 6, tex: null, pins: [], rows: [] }));
    expect(drawn.filter((line) => line.startsWith("ask:"))).toHaveLength(4);
    expect(drawn).toContain("all");
  });
  test("pinned chats and the reader's sections come before the rest, each under its name", () => {
    const pins = [rows[0]!, { ...chat("b", "2026-12-23T10:00:00Z"), filed: "Boats" }, { ...chat("a", ""), filed: "Ads" }];
    expect(draws(phoneMailLines({ asks: [], waiting: 0, tex: null, pins, rows }))).toEqual(["Pinned", "chat:old", "Ads", "chat:a", "Boats", "chat:b", "Chats", "chat:new"]);
  });
  test("a section whose only chat an ask names has no heading over nothing", () => {
    expect(draws(phoneMailLines({ asks: [ask("a", "b")], waiting: 1, tex: null, pins: [{ ...chat("b", "2026-12-23T10:00:00Z"), filed: "Boats" }], rows: [] }))).toEqual(["Waiting on you", "ask:a", "Chats"]);
  });

  test("with nothing in it, read to the end, it says so in place of Chats", () => {
    expect(draws(phoneMailLines({ ...nothing, read: true }))).toEqual(["none"]);
    expect(draws(phoneMailLines({ ...nothing, tex: TEX, read: true }))).toEqual(["tex", "none"]);
    // Somebody there is no mail with yet is not drawn, so they don't count.
    expect(draws(phoneMailLines({ ...nothing, rows: [chat("never", "")], read: true }))).toEqual(["none"]);
  });
  test("it is never called empty before it has all been read", () => {
    expect(draws(phoneMailLines({ ...nothing, read: false }))).toEqual(["Chats"]);
  });
  test("with one chat, or with something waiting, Chats is said as before", () => {
    expect(draws(phoneMailLines({ ...nothing, rows: [chat("new", "2026-12-24T10:00:00Z")], read: true }))).toEqual(["Chats", "chat:new"]);
    expect(draws(phoneMailLines({ ...nothing, asks: [ask("a", null)], waiting: 1, read: true }))).toEqual(["Waiting on you", "ask:a", "Chats"]);
    expect(draws(phoneMailLines({ ...nothing, waiting: 2, read: true }))).toEqual(["Waiting on you", "all", "Chats"]);
    // A pinned chat with no mail yet is drawn, so the list is not empty.
    expect(draws(phoneMailLines({ ...nothing, pins: [chat("never", "")], read: true }))).toEqual(["Pinned", "chat:never", "Chats"]);
  });
});

describe("whether the phone's Mail list has all been read", () => {
  const list = { rows: [], next: null, failed: false };
  test("only once the chats and the asks are in, with no more to come", () => {
    expect(mailRead(list, [])).toBe(true);
    expect(mailRead(list, null)).toBe(false);
    expect(mailRead({ ...list, rows: null }, [])).toBe(false);
    expect(mailRead({ ...list, failed: true }, [])).toBe(false);
    expect(mailRead({ ...list, next: "50" }, [])).toBe(false);
  });
  test("an empty list read again behind keeps saying so; the first read and a failed one never do", async () => {
    const settle = async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    };
    const empty: ChatsPage = { chats: [], next: null, people: {} };
    const answers: { land: (page: ChatsPage) => void; fail: (why: Error) => void }[] = [];
    const mail = fakeMail({ threads: [] });
    // The Team list, read ahead, is answered at once.
    mail.api.chats = (view) => (view === "team" ? Promise.resolve(empty) : new Promise<ChatsPage>((land, fail) => void answers.push({ land, fail })));
    const store = new MailStore(mail.api, mail.live, null, ME);
    const drawn = () => {
      const { chats, asks } = store.get();
      return draws(phoneMailLines({ ...nothing, rows: chats.inbox.rows ?? [], read: mailRead(chats.inbox, asks.sections === null ? null : []) }));
    };
    const stop = store.open();
    await settle();
    expect(drawn()).toEqual(["Chats"]);
    answers[0]!.land(empty);
    await settle();
    expect(drawn()).toEqual(["none"]);
    store.refresh();
    await settle();
    expect(store.get().chats.inbox.loading).toBe(true);
    expect(drawn()).toEqual(["none"]);
    answers[1]!.fail(new Error("made up"));
    await settle();
    expect(drawn()).toEqual(["Chats"]);
    stop();
  });
});

const source = (path: string) => readFileSync(join(__dirname, "../../features/console", path), "utf8");

describe("where the phone shell is drawn", () => {
  test("on any phone, the app and a browser, for anybody signed in: no flag (Dev2, 2026-12-24: only staff use Context on a phone)", () => {
    const state = source("phoneShell/usePhoneShellState.ts");
    expect(state).toContain("const on = phone && (forced || (signedIn && !HELD));");
    expect(state).not.toContain("useFlag");
  });
  test("a fixture build and a test run keep it to its own screen, so what drives the phone before it still does", () => {
    expect(source("phoneShell/usePhoneShellState.ts")).toContain('const HELD = process.env.EXPO_PUBLIC_E2E_FIXTURE === "1" || process.env.EXPO_PUBLIC_PHONE_SHELL === "off";');
  });
  test("with it off the shell draws the console as it was, and nothing of its own", () => {
    expect(source("phoneShell/PhoneShell.tsx")).toContain("if (!shell.on) return <PageMemoryProvider value={shell.pages}>{children}</PageMemoryProvider>;");
  });
  test("the bar is on the four tabs only, and on Work's two pages but not what is opened from them, and gives its place to what can be done with the notes picked", () => {
    const shell = source("phoneShell/PhoneShell.tsx");
    expect(shell).toContain('const list = over !== null || (mailOpen ? shell.mailNew !== null : page === "list" || (page === "work" && (workPage?.back ?? null) === null));');
    expect(shell).toMatch(/\) : !list \|\| selecting \? null : mail === undefined \? \(\s*<PhoneTabBar/);
  });
  test("the home New key offers the phone's make menu a drawing too (SUPA-545, pass-1 finding 3)", () => {
    const shell = source("phoneShell/PhoneShell.tsx");
    expect(shell).toMatch(/newKeyFor\(\{ note: makes\.note\?\.onPress, csv: makes\.csv, drawing: makes\.drawing, meeting: makes\.record \}/);
  });
});
