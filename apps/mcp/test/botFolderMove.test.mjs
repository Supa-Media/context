// A bot's folder moved inside `bots/` by the workspace object itself, with no call to the control plane (a
// folder directly inside a job's folder moves in the object at ~180 ms instead of through `/gateway/moves/start`).
// Through the real object (`workspaceStore.js`), after `ws.write.move` of `bots/<bot>/` to `bots/<owner>/<bot>/`:
//   (a) a new mail line in a note in the moved folder tells the bot, named by its card, at the note's new path, and
//       the bot's check-in finds it there;
//   (b) the routine of an area the bot holds still resolves to the bot and is sent to it;
//   (c) the bot's card (what mail names, bindings and routines look a bot up by) is found at its new path, and a
//       folder renamed by the move gives the bot the mail name its card now says at once.
// Nothing about a bot is kept by path outside the rows (`botDirectory.js` reads the cards from the rows each time,
// with a two-second memo the tree change clears), so this proves the move tells the object's watchers.
//
// Sabotage, confirmed to fail here (2026-11-29): `treeChanged(store, result)` dropped from `serveWrites.js` fails the
// rename case (the routine goes to the old mail name); `bots.forget()` dropped from `areaRoutines.js` `treeChanged`
// fails it the same way; restoring the old rule (`jobs.includes(parentOf(from))` deferring every folder directly
// inside a job's folder) fails both cases with DEFER. Fake values only.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";

const WS = "ws_fake";
const AREA = "areas/velocity";
const ROUTINE = `${AREA}/routines/daily/check-speed.md`;
const DAILY = "---\nat: 9:00 am\n---\nCheck open to live.\n";
const card = (holder) => `---\nholder: ${holder}\nkind: agent\nbot: speed\nbelongs_to: "@ada"\nreach: webhook\n---\n`;
const FOLDERS = ["areas", AREA, `${AREA}/routines`, `${AREA}/routines/daily`, "bots", "bots/speed", "bots/speed/mail"];

function withMail(text, entry) {
  const { changes, error } = mail.appendMail(text, entry);
  assert.equal(error, undefined);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}

/** The access the object judges by, `areas` and `bots` for the team, and the rules it renders to (so they agree). */
const TEAM_FOLDERS = ["areas", "bots"];
const ACCESS = {
  version: 1,
  rows: TEAM_FOLDERS.map((path) => ({ token: `folder:${path}`, kind: "folder", path, base: "team", grantees: [] })),
  pending: [],
  accounts: false,
  sealsChats: false,
  moving: 0,
};
function rulesFor(audience) {
  const { rules, overrides } = renderAccess(withChatSeal(TEAM_FOLDERS.map((path) => ({ path, noteId: `folder:${path}`, kind: "folder", grantees: [], base: "team" }))), audience);
  return { accessVersion: 1, folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })), notes: [...overrides].map(([path, visibility]) => ({ path, visibility })) };
}

async function world({ holder = "Speed" } = {}) {
  const told = [];
  const controlPlane = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    controlPlane.push(path);
    if (path === "/gateway/bots/mail") told.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ ok: true, status: 200 }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const { sql, transact } = durableSqlite();
  const waits = [];
  const state = {
    id: { toString: () => "object-bot-folder-move" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => waits.push(promise),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
  const store = object.ready();
  store.rows.pinWorkspace(WS);
  store.rows.put(FOLDERS.map((path) => ({ id: `folder:${path}`, path, kind: "folder", at: 1 })));
  const ids = new Map();
  const putNote = async (path, text) => {
    const noteId = `0199b000-0000-7000-8000-0000000000${String(ids.size + 1).padStart(2, "0")}`;
    ids.set(path, noteId);
    const written = await store.objects.put(`notes/${noteId}.md`, text);
    store.rows.put([{ id: `row:${noteId}`, noteId, path, kind: "file", storageKey: `notes/${noteId}.md`, etag: written.etag, at: 2 }]);
  };
  await putNote("bots/speed/about.md", card(holder));
  await putNote("bots/speed/mail/ada.md", withMail("", { from: "@ada", text: "Old ask.", at: "2026-11-01T00:00:00.000Z" }));
  await putNote(`${AREA}/about.md`, `---\nowner: ${holder}\n---\n`);
  await putNote(ROUTINE, DAILY);
  store.rows.setHome("object");
  store.rows.markBackfilled(1);

  const call = async (op, body) =>
    await (
      await object.fetch(
        new Request(`https://tex-store.internal/${op}`, {
          method: "POST",
          headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
          body: JSON.stringify({ workspaceId: WS, ...body }),
        }),
      )
    ).json();
  await call("ws.apply", { rows: [], removed: [], at: 3, rules: { member: rulesFor("member"), guest: rulesFor("guest") }, access: ACCESS });
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.allSettled(waits.splice(0));
    }
  };
  /** A new line appended to the note now at `path`, saved in the object as any save is. */
  const writeMail = async (path, entry) => {
    const row = store.rows.byPath(path);
    assert.ok(row?.noteId, `no note at ${path}`);
    const before = new TextDecoder().decode(store.objects.get(`notes/${row.noteId}.md`).body);
    await store.objects.put(`notes/${row.noteId}.md`, withMail(before, entry));
    await settle();
  };
  return { store, call, told, controlPlane, settle, writeMail, ids, restore: () => (globalThis.fetch = realFetch) };
}

const movesThroughConvex = (paths) => paths.filter((path) => path.startsWith("/gateway/moves"));

test("a bot's folder regrouped under its owner in the object keeps its mail, routines and card", async () => {
  const w = await world();
  try {
    const moved = await w.call("ws.write.move", { from: "bots/speed", to: "bots/ada/speed", scope: "private" });
    assert.equal(moved.ok, true, JSON.stringify(moved));
    assert.equal(moved.to, "bots/ada/speed");
    await w.settle();
    assert.deepEqual(movesThroughConvex(w.controlPlane), [], "the move asked the control plane");

    // The rows moved: the card and the mail note answer at the new path, by the same note ids, and not at the old.
    assert.equal(w.store.rows.byPath("bots/ada/speed/about.md")?.noteId, w.ids.get("bots/speed/about.md"));
    assert.equal(w.store.rows.byPath("bots/ada/speed/mail/ada.md")?.noteId, w.ids.get("bots/speed/mail/ada.md"));
    assert.equal(w.store.rows.byPath("bots/speed/about.md"), null);

    // (c) The card is found at its new path, by its mail name and by the holder line an area names.
    const bots = w.store.areaRoutines.bots;
    assert.equal(bots.cardOfMail("speed")?.path, "bots/ada/speed/about.md");
    assert.equal(bots.cardOf("Speed")?.path, "bots/ada/speed/about.md");
    assert.equal(bots.mailOf("Speed"), "speed");

    // (a) A new line in the moved mail note tells the bot, at the note's new path, and its check-in finds it there.
    w.told.length = 0;
    await w.writeMail("bots/ada/speed/mail/ada.md", { from: "@ada", to: "speed", text: "Still there?", at: new Date().toISOString() });
    assert.deepEqual(
      w.told.map(({ bot, area, note, from }) => ({ bot, area, note, from })),
      [{ bot: "speed", area: "bots/ada/speed", note: "bots/ada/speed/mail/ada.md", from: "@ada" }],
    );
    const check = await w.call("ws.bots.check", { bot: "speed", scope: "private" });
    assert.equal(check.served, true, JSON.stringify(check));
    assert.deepEqual(check.items.map((item) => item.note), ["bots/ada/speed/mail/ada.md"]);

    // (b) The routine of the area it holds still goes to it.
    w.told.length = 0;
    assert.deepEqual(w.store.areaRoutines.runNow(ROUTINE), { outcome: "sent" });
    await w.settle();
    assert.deepEqual(w.told.map(({ type, bot, area, note }) => ({ type, bot, area, note })), [{ type: "routine", bot: "speed", area: AREA, note: ROUTINE }]);
    assert.deepEqual(movesThroughConvex(w.controlPlane), []);
  } finally {
    w.restore();
  }
});

test("a bot's folder moved to another owner and renamed in the object gives it its new mail name at once", async () => {
  // A card with no `mail_name:` signs with its folder's name, so the rename changes the name mail and routines reach.
  const w = await world({ holder: "Speed" });
  try {
    // Read once before the move, so the cards' memo holds the old folder.
    assert.equal(w.store.areaRoutines.bots.mailOf("Speed"), "speed");
    assert.deepEqual(w.store.areaRoutines.runNow(ROUTINE), { outcome: "sent" });
    await w.settle();
    assert.equal(w.told.at(-1)?.bot, "speed");

    const moved = await w.call("ws.write.move", { from: "bots/speed", to: "bots/kim/pace", scope: "private" });
    assert.equal(moved.ok, true, JSON.stringify(moved));
    await w.settle();
    assert.deepEqual(movesThroughConvex(w.controlPlane), [], "the move asked the control plane");

    // (c) At once, with no wait for the memo: the card at its new path, and the name its folder now gives it.
    assert.equal(w.store.areaRoutines.bots.cardOf("Speed")?.path, "bots/kim/pace/about.md");
    assert.equal(w.store.areaRoutines.bots.mailOf("Speed"), "pace");

    // (b) The routine goes to the new name (a minute and more after the first, so it is not "recent").
    w.told.length = 0;
    assert.deepEqual(w.store.areaRoutines.runNow(ROUTINE, Date.now() + 2 * 60_000), { outcome: "sent" });
    await w.settle();
    assert.deepEqual(w.told.map(({ type, bot }) => ({ type, bot })), [{ type: "routine", bot: "pace" }]);

    // (a) Mail in the moved folder tells it by that name, at the new path.
    w.told.length = 0;
    await w.writeMail("bots/kim/pace/mail/ada.md", { from: "@ada", text: "New name?", at: new Date().toISOString() });
    assert.deepEqual(
      w.told.map(({ bot, area, note }) => ({ bot, area, note })),
      [{ bot: "pace", area: "bots/kim/pace", note: "bots/kim/pace/mail/ada.md" }],
    );
  } finally {
    w.restore();
  }
});

