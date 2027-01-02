// The real workspace object over an in-memory disk, for the `chartApart*` tests. Fake values only.
// `withoutChart(run)` runs with no app that keeps an org chart; `world({ disk: other.disk })` wakes a second
// object over the first one's storage, as a deploy does.
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { orgChart } from "../src/workspaceStore/orgChart.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { withoutOrganization } from "./helpers/organizationParts.mjs";
import { durableSqlite } from "./durableSqlite.mjs";

export const WS = "ws_chart_apart";
export const LEAD = "organization/positions/lead/about.md";
export const SEAT = "organization/positions/forge-seat/about.md";
export const PERSON = "areas/people/ada.md";
export const CARD = "bots/ada/forge/about.md";
export const DIRECT = "inbox/mail/direct/pos-1--pos-3.md";
export const ROOTS = ["bots", "organization", "inbox", "areas", "projects"];
export const NOTES = {
  [LEAD]: "---\npos: pos-1\ntitle: Lead\nkind: human\nactor: acct-ada\n---\n",
  [SEAT]: "---\npos: pos-3\ntitle: Forge's seat\nkind: bot\nactor: forge\nreports_to: pos-1\n---\n",
  [PERSON]: '---\nkind: person\nhandle: "@ada"\ndelegate: forge\n---\n# Ada\n',
  [CARD]: '---\nholder: Forge\nkind: agent\nbot: forge\nbelongs_to: "@ada"\nreach: webhook\n---\n# Forge\n',
};

/** Run with the given chart apps registered ({} for none), then put back what was there. */
export async function withCharts(apps, run) {
  const { chartBindings } = await import("../src/apps/bindings/chart.js");
  const kept = { ...chartBindings };
  for (const id of Object.keys(chartBindings)) delete chartBindings[id];
  Object.assign(chartBindings, typeof apps === "function" ? apps(kept) : apps);
  try {
    return await run();
  } finally {
    for (const id of Object.keys(chartBindings)) delete chartBindings[id];
    Object.assign(chartBindings, kept);
  }
}

/** A build with no Organization at all: nothing supplies the chart here, and the gateway has none of its named parts. */
export const withoutChart = (run) => withCharts({}, () => withoutOrganization(run));

/** `disk` from an earlier world wakes over what it stored; `notes` are saved on a new one. */
export async function world({ notes = NOTES, disk = null, settings = {} } = {}) {
  const storage = disk ?? { ...durableSqlite(), at: 1, next: 0, ids: new Map() };
  const asked = [];
  const sql = { exec: (query, ...binds) => (asked.push(query), storage.sql.exec(query, ...binds)) };
  const state = {
    id: { toString: () => WS },
    storage: { sql, transactionSync: storage.transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise?.catch?.(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const env = {
    CONTEXT_ORG_CORE: "on",
    CONTEXT_POSITION_ACTOR_LINKS: "on",
    CONTEXT_UNIFIED_INBOX: "on",
    CONTEXT_DELEGATE_SEAT: "on",
    ...settings,
    GATEWAY_SECRET: "fixture-only-secret-not-for-deployment",
    WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: (request) => object.fetch(request) }) },
  };
  const object = new WorkspaceStore(state, env);
  const raw = object.ready();
  const rowOf = (path) => raw.rows.list().rows.find((row) => row.path === path) ?? null;
  const folder = (path) => {
    if (path === "" || storage.ids.has(path)) return;
    folder(path.split("/").slice(0, -1).join("/"));
    storage.ids.set(path, `folder-${(storage.next += 1)}`);
    raw.rows.put([{ id: storage.ids.get(path), path, kind: "folder", at: (storage.at += 1) }]);
  };
  /** Save a note's text at `path`: its row first, then its bytes, as a save lands. */
  async function save(path, body) {
    folder(path.split("/").slice(0, -1).join("/"));
    const held = rowOf(path);
    const noteId = held?.noteId ?? `0199a000-0000-7000-8000-${String((storage.next += 1)).padStart(12, "0")}`;
    const storageKey = `notes/${noteId}.md`;
    await new Promise((resolve) => setTimeout(resolve, 2));
    const row = { ...(held ?? {}), id: held?.id ?? `row-${noteId}`, path, noteId, storageKey, etag: held?.etag ?? "new", uploaded: Date.now(), size: body.length, kind: "file" };
    if (!held) raw.rows.put([{ ...row, at: (storage.at += 1) }]);
    const { etag } = await raw.objects.put(storageKey, body);
    raw.rows.put([{ ...row, etag, at: Math.max(held?.at ?? 0, (storage.at += 1)) + 1 }]);
  }
  if (!disk) {
    raw.rows.pinWorkspace(WS);
    for (const [path, body] of Object.entries(notes)) await save(path, body);
    raw.rows.setHome("object");
    raw.rows.setEncryption("none");
    raw.rows.markBackfilled(1);
    for (const prefix of ROOTS) folder(prefix);
    const rows = ROOTS.map((prefix) => ({ token: storage.ids.get(prefix), kind: "folder", path: prefix, base: "team", grantees: [] }));
    const sealed = withChatSeal(rows.map((row) => ({ path: row.path, noteId: row.token, kind: row.kind, base: row.base, grantees: [] })));
    const rulesOf = (audience) => ({ accessVersion: 5, folders: renderAccess(sealed, audience).rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })), notes: [] });
    const response = await object.fetch(
      new Request("https://ws.test/call", {
        method: "POST",
        headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
        body: JSON.stringify({ workspaceId: WS, rows: [], removed: [], at: 1, rules: { member: rulesOf("member"), guest: rulesOf("guest") }, access: { version: 5, rows, pending: [], accounts: false, sealsChats: false, moving: 0 } }),
      }),
    );
    const applied = await response.json();
    assert.equal(applied.access.kept, true, JSON.stringify(applied));
  }
  const line = async (said) => {
    let text = textOf(DIRECT) ?? "# Direct\n";
    const last = said.mailKind === "ask" ? null : mail.parseMail(text).events.filter((event) => event.kind === "mail").at(-1);
    const outcome = mail.appendMail(text, { ...(last ? { replyTo: last.at } : {}), at: new Date().toISOString(), ...said });
    assert.equal(outcome.error, undefined);
    for (const change of outcome.changes) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
    await save(DIRECT, text);
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const db = object.meter.sql;
  const client = workspaceClient(env, WS);
  const textOf = (path) => (rowOf(path) ? new TextDecoder().decode(raw.objects.get(rowOf(path).storageKey).body) : null);
  return {
    disk: storage,
    object,
    raw,
    db,
    client,
    save,
    textOf,
    seats: (now) => orgChart(db, now).seats,
    /** The statements `run` asks of the disk. */
    statements: async (run) => {
      asked.length = 0;
      await run();
      return asked.length;
    },
    /** The lead's ask of pos-3, written in the two positions' conversation. */
    ask: (words) => line({ from: "@ada", to: "role:pos-3", mailKind: "ask", text: words }),
    /** Any line there; a reply answers the newest one. */
    line,
    /** What `bot` is owed for pos-3, as its check-in says. */
    owed: async (bot) => (await client.botsCheck({ bot, scope: "team" })).items.filter((item) => item.kind === "mail" && item.position === "pos-3"),
  };
}
