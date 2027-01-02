/**
 * @jest-environment jsdom
 */

/**
 * Group chats on Agent Mail (SUPA-292; Seyi, 2026-12-24: "easily create groups"), over made-up mail: one is started
 * from New message, opens as a chat with its name, and whoever is in it changes who is.
 *
 * SABOTAGE: draw the group's sides from `place.parties` in `MailApp` and the "added" test fails; let `GroupDetails`
 * draw its keys whatever `inIt` says and "reading along" does; leave the group's own line out of `startOf` and the wire
 * test does.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { addressOf } from "../../../../packages/mail/screens/app/data/address";
import { boxName, groupKey, nameFrom, newGroupOf, pickable, sameGroupName, TEAM_READS } from "../../../../packages/mail/screens/app/data/groups";
import { knowPeople } from "../../../../packages/mail/screens/app/data/names";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_GROUPS, GROUP_DIRECTS, GROUP_PEOPLE, GROUP_THREADS } from "../../../../packages/mail/screens/app/fake/groups";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { liveApi } from "../../../../packages/mail/screens/app/live/liveApi";
import { mailSender } from "../../../../packages/mail/screens/app/live/mailSender";
import { Wire } from "../../../../packages/mail/screens/app/live/wire";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const words = () => host.textContent ?? "";
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
async function press(id: string) {
  const node = find(id);
  if (!node) throw new Error(`nothing to press: ${id}`);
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
const harbor = (groups = FAKE_GROUPS) => fakeMail({ threads: GROUP_THREADS, named: GROUP_PEOPLE, directs: GROUP_DIRECTS, groups });
async function show(width: number, mail: FakeMail = harbor()) {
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
  knowPeople([]);
});

for (const [where, width] of [["a computer", 1400], ["a phone", 390]] as const) {
  test(`on ${where}, a group is started from New message and opens under the name of who is in it`, async () => {
    const mail = await show(width);
    // A phone's key is in the bar at the bottom, and known by its words.
    const start = find("agent-mail-new") ?? host.querySelector<HTMLElement>('[aria-label="New"]');
    await act(async () => void start!.click());
    await settle();
    await press("agent-mail-new-group-key");
    expect(find("agent-mail-group-start")!.getAttribute("aria-disabled")).toBe("true");
    expect(words()).toContain(TEAM_READS);
    await press("agent-mail-pick-marlow");
    expect(find("agent-mail-pick-marlow")!.getAttribute("role")).toBe("checkbox");
    expect(find("agent-mail-pick-marlow")!.getAttribute("aria-checked")).toBe("true");
    // Two is a chat like any other, so the key waits for a third.
    expect(find("agent-mail-group-start")!.getAttribute("aria-disabled")).toBe("true");
    await press("agent-mail-pick-tansy");
    await press("agent-mail-pick-pike");
    expect(find("agent-mail-group-name")!.getAttribute("placeholder")).toBe("Marlow, Tansy and @pike");
    expect(find("agent-mail-group-start")!.textContent).toBe("Start group of 4");
    await press("agent-mail-group-start");
    expect(find("agent-mail-words")!.getAttribute("placeholder")).toBe(width > 700 ? "Message Marlow, Tansy and @pike" : "Message the group");
    expect(mail.asked).not.toContain("start");
    await type("agent-mail-subject", "Saturday");
    await type("agent-mail-words", "Who is bringing the boats?");
    await press("agent-mail-send");
    await settle();
    expect(mail.threads.at(-1)).toMatchObject({ topic: "Saturday", chat: "group-2" });
    expect((await mail.api.chats("inbox")).chats.find((row) => row.chat === "group-2")).toMatchObject({ title: "Marlow, Tansy and @pike", group: { in: true } });
  });
}

test("whoever is in a group renames it, takes someone out and adds someone, and the panel says who is in it now", async () => {
  await show(1400);
  await press("agent-mail-chat-group-regatta");
  await press("agent-mail-who");
  const panel = () => find("agent-mail-group")!.textContent!;
  expect(panel()).toMatch(/Regatta week.*4 in it.*You.*Marlow.*Quill.*@pike/);
  await press("agent-mail-remove-pike");
  expect(panel()).toContain("3 in it");
  expect(find("agent-mail-member-pike")).toBeNull();
  await press("agent-mail-group-add");
  expect(find("agent-mail-add-someone")!.textContent).toContain(TEAM_READS);
  expect(find("agent-mail-pick-marlow")).toBeNull();
  await press("agent-mail-pick-della");
  await press("agent-mail-add");
  expect(find("agent-mail-member-della")).not.toBeNull();
  await press("agent-mail-group-rename");
  await type("agent-mail-group-name", "Race week");
  await press("agent-mail-group-save");
  expect(panel()).toMatch(/Race week.*4 in it/);
  expect(find("agent-mail-who")!.textContent).toBe("Race week4 in it");
});

test("a change the server refuses says so where it was asked, and changes nothing", async () => {
  const mail = harbor();
  mail.api.group = async () => "A group needs someone else in it.";
  await show(1400, mail);
  await press("agent-mail-chat-group-regatta");
  await press("agent-mail-who");
  await press("agent-mail-remove-pike");
  expect(find("agent-mail-group")!.textContent).toContain("A group needs someone else in it.");
  expect(find("agent-mail-member-pike")).not.toBeNull();
});

const pick = async (...ids: string[]) => {
  for (const id of ids) await press(`agent-mail-pick-${id}`);
};
const making = async (mail?: FakeMail, width = 1400) => {
  const shown = await show(width, mail);
  await press("agent-mail-new");
  await press("agent-mail-new-group-key");
  return shown;
};
const key = (id: string, name: string) => act(async () => void find(id)!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));

test("a name a group already has is said at Start, before anything is written", async () => {
  const mail = await making();
  await pick("marlow", "tansy");
  await type("agent-mail-group-name", "regatta  WEEK");
  await press("agent-mail-group-start");
  expect(find("agent-mail-new-group")!.textContent).toContain("There’s already a group with that name.");
  expect(document.activeElement).toBe(find("agent-mail-group-name"));
  await type("agent-mail-group-name", "Race week");
  expect(find("agent-mail-new-group")!.textContent).not.toContain("already a group");
  await press("agent-mail-group-start");
  expect(find("agent-mail-who")!.textContent).toContain("Race week");
  expect(mail.asked).not.toContain("start");
});

test("a first message the server refused over its name goes again once the group is renamed, with nothing typed twice", async () => {
  const mail = harbor();
  const starts: string[] = [];
  const { start } = mail.api;
  mail.api.start = async (what) => {
    starts.push(what.chat);
    return newGroupOf(what.chat)?.name === "Crew" ? { ok: false, problem: "There's already a group with that name. Pick another name." } : start(what);
  };
  await making(mail);
  await pick("marlow", "tansy");
  await type("agent-mail-group-name", "Crew");
  await press("agent-mail-group-start");
  await type("agent-mail-subject", "Saturday");
  await type("agent-mail-words", "Who is bringing the boats?");
  await press("agent-mail-send");
  await settle();
  await press("agent-mail-unsent-group");
  await press("agent-mail-group-rename");
  await type("agent-mail-group-name", "Boat crew");
  await press("agent-mail-group-save");
  await settle();
  await settle();
  expect(starts.map((chat) => newGroupOf(chat)!.name)).toEqual(["Crew", "Boat crew"]);
  expect(mail.threads.at(-1)).toMatchObject({ topic: "Saturday" });
  expect(find("agent-mail-unsent-retry")).toBeNull();
  expect((await mail.api.chats("inbox")).chats.filter((row) => row.title === "Boat crew")).toHaveLength(1);
});

test("before its first message a group is renamed, added to and taken from, down to three", async () => {
  await making();
  await pick("marlow", "tansy", "pike");
  await press("agent-mail-group-start");
  await type("agent-mail-words", "Half a thought");
  await press("agent-mail-who");
  const panel = () => find("agent-mail-group")!.textContent!;
  expect(panel()).toMatch(/4 in it.*You.*Marlow.*Tansy.*@pike/);
  await press("agent-mail-remove-pike");
  expect(panel()).toContain("3 in it");
  expect(find("agent-mail-remove-tansy")).toBeNull();
  await press("agent-mail-group-add");
  await pick("della");
  await press("agent-mail-add");
  expect(panel()).toMatch(/4 in it.*@della/);
  expect(find("agent-mail-who")!.textContent).toContain("Marlow");
  expect((find("agent-mail-words") as HTMLTextAreaElement).value).toBe("Half a thought");
});

test("Escape clears the search first, and going back keeps who was picked", async () => {
  await making();
  await pick("marlow", "tansy");
  await type("agent-mail-pick-q", "Qui");
  await key("agent-mail-pick-q", "Escape");
  expect((find("agent-mail-pick-q") as HTMLInputElement).value).toBe("");
  expect(find("agent-mail-new-group")).not.toBeNull();
  await press("agent-mail-group-back");
  await press("agent-mail-new-group-key");
  expect(find("agent-mail-group-start")!.textContent).toBe("Start group of 3");
});

test("Space ticks a box, and at twelve the rest can't be ticked and the list says why", async () => {
  await making();
  await key("agent-mail-pick-marlow", " ");
  expect(find("agent-mail-pick-marlow")!.getAttribute("aria-checked")).toBe("true");
  const rows = () => [...host.querySelectorAll<HTMLElement>('[role="checkbox"]')];
  for (const row of rows().filter((each) => each.getAttribute("aria-checked") !== "true").slice(0, 10)) await act(async () => void row.click());
  expect(find("agent-mail-group-full")!.textContent).toContain("12");
  expect(rows().filter((each) => each.getAttribute("aria-disabled") === "true").length).toBeGreaterThan(0);
  expect(find("agent-mail-pick-marlow")!.getAttribute("aria-disabled")).not.toBe("true");
});

test("two names are one only where the server takes them for one", () => {
  expect(sameGroupName("Regatta Week", "regatta-week")).toBe(true);
  expect(sameGroupName("Café crew", "cafe crew")).toBe(true);
  expect(sameGroupName("Регата 2026", "Встреча 2026")).toBe(false);
  expect(sameGroupName("Регата 2026", "регата  2026")).toBe(true);
  expect(sameGroupName("2026", "Регата 2026")).toBe(false);
});

test("a long group name gives way to words that fit one line in the box", () => {
  expect(boxName("Regatta week", true)).toBe("Regatta week");
  expect(boxName("@pike, Marlow and Quill", true)).toBe("the group");
  expect(boxName("@pike, Marlow and Quill", false)).toBe("@pike, Marlow and Quill");
});

test("someone reading along sees who is in a group and no way to change it", async () => {
  const mail = harbor({ "group-regatta": { name: "Regatta week", members: ["marlow", "quill", "pike"] } });
  await show(1400, mail);
  await press("agent-mail-view-team");
  await press("agent-mail-chat-group-regatta");
  await press("agent-mail-who");
  expect(find("agent-mail-group")!.textContent).toMatch(/3 in it/);
  for (const id of ["agent-mail-group-rename", "agent-mail-group-add", "agent-mail-remove-pike"]) expect(find(id)).toBeNull();
});

test("people of the workspace who hold no position and have no mail can be picked, and nobody twice", () => {
  knowPeople([{ handle: "ada" }, { handle: "pike", name: "Pike Reed" }, { handle: "noor", name: "Noor Haddad" }]);
  const pike = { id: "pos-4", name: "@pike", seat: "Ferry lead", kind: "person" as const };
  const bot = { id: "marlow", name: "marlow", seat: "", kind: "bot" as const };
  const lists = (more: object) => pickable({ found: [pike, bot], words: "", yours: new Set(["pos-4"]), inIt: [], me: "ada", ...more });
  expect(lists({}).yours).toEqual([pike]);
  expect(lists({}).others.map((each) => each.id)).toEqual(["marlow", "@noor"]);
  expect(lists({ found: [], words: "had" }).others.map((each) => each.id)).toEqual(["@noor"]);
  expect(lists({ inIt: [pike, { ...pike, id: "@noor", name: "@noor" }] })).toEqual({ yours: [], others: [bot] });
});

test("a picked group goes to the server whole, and one sent on a lost answer is found by its name", async () => {
  const parties = [{ id: "marlow", name: "marlow", seat: "", kind: "bot" as const }, GROUP_PEOPLE.pike!];
  const key = groupKey({ name: " Regatta--week ", with: parties });
  expect(newGroupOf(key)).toEqual({ name: "Regatta--week", with: parties });
  expect(newGroupOf("new:marlow")).toBeNull();
  const sent: unknown[] = [];
  const wire = new Wire("@ada");
  expect(wire.sides(key, {})).toEqual(parties);
  const api = liveApi(async (body) => (sent.push(body), { status: 200, body: { ok: true, thread: "n:t_1", chat: "n", at: 1 } }), wire);
  await api.start({ chat: key, topic: "Boats", text: "Hi" });
  await api.group("n", { add: ["@pike"] });
  expect(sent).toEqual([{ start: { group: { name: "Regatta--week", members: ["marlow", "pike"] }, topic: "Boats", text: "Hi" } }, { group: { chat: "n", add: ["@pike"] } }]);
  // An address names a note, and it has none yet.
  expect(addressOf({ view: "inbox", place: { kind: "chat", chat: key, parties }, open: null, asked: null, page: null, find: null }, {} as never, false)).toBeNull();
  const mail = harbor();
  const waiting = { id: "w", at: "", thread: null, text: "", problem: null, chat: groupKey({ name: "Regatta week", with: parties }), topic: "Start times" };
  expect(await mailSender(mail.api, "ada").find(waiting as never)).toHaveLength(1);
  expect(await mailSender(mail.api, "ada").find({ ...waiting, chat: groupKey({ name: "", with: parties }) } as never)).toEqual([]);
});

test("a long list of names is cut to what a name may hold", () => {
  const many = Array.from({ length: 11 }, (_, n) => ({ id: `b${n}`, name: `Someone ${n}`, seat: "", kind: "bot" as const }));
  expect(nameFrom(many)).toMatch(/ and \d+ more$/);
  expect(nameFrom(many).length).toBeLessThanOrEqual(80);
});
