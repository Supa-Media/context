/**
 * The Context usage source (`src/data/sync/runUsage.js`, `src/usage/`): Context-wide activity written, by person
 * ids nobody can reverse, into the one workspace this deployment names, in sheets only its owners can open.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `armUsage` skipping the slug check: "only the workspace the deployment names can turn it on" fails.
 * 2. `ownersOnly` checking the member rendering alone: "a sheet anyone but owners can open stops the source" fails
 *    on the guest-listed sheet.
 * 3. `usageRows` writing the account id instead of its MAC: "no account id reaches a sheet" fails.
 * 4. `markCaller` counting the app's own calls: "the app and Tex are not callers" fails.
 * 5. `mergeSynced` ignoring `handColumns`: "a bug's status is the team's" fails.
 * 6. `usageRows` taking any channel: "a bug row is a reference, a time, a person id and a channel" fails.
 * 7. `usageRows` taking the held channel before the exported one: "a sign-up's channel: a real exported one fills" fails.
 * 8. `ownersOnly` checking `present` (the sheets found) instead of every path: "a missing optional sheet's path is
 *    still checked owners only" fails on the guest-listed missing connector-calls.csv.
 * 9. `usageRows` taking any ref value: "a sign-up's ref token ..." fails; dropping `addedColumns` from the merge:
 *    "a sign-ups sheet made before the ref column gains it ..." fails.
 * 10. `mergeSynced` filling a fill column over a typed cell: "a bug's answered fills itself ..." fails; dropping
 *     `fillColumns` from the merge fails the same test on `b`.
 * 11. The run not dropping the sheets' rows of `testPeople`: "a test user's rows leave every sheet" fails.
 * 12. `toolDayRows` writing the oldest day (which may have begun before the rows), or `toolsSinceOf` reading a day
 *     and two hours on every run instead of from the newest row: "Tex's tool calls fill tex-tool-calls.csv ..." fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataNamespace, dataObject, guestRules, NOW, noteId, RULES, roleOf, skip, world } from "./dataSyncWorld.mjs";
import { R2Store } from "../src/store/r2.js";
import { parseSheet } from "../src/sheets/csv.js";
import { readFileSync } from "node:fs";
import { ONBOARDING_CAPABILITIES, REF_TOKEN, SIGNUP_CHANNELS, usageReadsSince, usageRows, usageWorkspaceOf, USAGE_SHEETS } from "../src/data/sync/runUsage.js";
import { usagePersonId } from "../src/usage/person.js";
import { deriveSearchQualityKey, searchMac } from "../src/search/quality.js";
import { forgetSentMarks, markPersonActive } from "../src/usage/mark.js";
import { markCaller } from "../src/mcp/usage.js";
import { workspaceClient } from "../src/workspaceStore/api.js";

const KEY = await deriveSearchQualityKey("r".repeat(64), "context-usage-person-v1");
const DAY = 86_400_000;
const USAGE_RULES = { ...RULES, etag: "m.u", folders: [...RULES.folders, { prefix: "data/usage", visibility: "private" }] };

const EXPORT = {
  activity: [
    { day: "2026-11-24", person: "aaaaaaaaaaaaaaaa", wrote: true, called: false },
    { day: "2026-11-25", person: "aaaaaaaaaaaaaaaa", wrote: false, called: true },
  ],
  texts: [
    { at: NOW - 60_000, userId: "uBea", outcome: "answered" },
    { at: NOW - 30_000, userId: "uBea", outcome: "failed" },
  ],
  signups: [{ at: NOW - 2 * 3_600_000, userId: "uBea" }],
  calls: [{ at: NOW - 5000, tool: "orient", ms: 540, ok: true, client: "Claude", weight: 2 }],
  connectors: [
    { at: NOW - 4000, tool: "send", action: "email", ok: false, cause: "refused", client: "Claude", surface: "mcp", ms: 120, weight: 1 },
    { at: NOW - 3000, tool: "send", action: "calendar", ok: true, cause: "held", client: "Tex", surface: "tex", ms: 300, weight: 3 },
  ],
  replies: [{ at: NOW - 59_000, kind: "one", seconds: 4.2 }],
  bugs: [
    { at: NOW - 90_000, userId: "uBea", channel: "tex", reference: "a".repeat(32) },
    { at: NOW - 80_000, userId: "uBea", channel: "app", reference: "b".repeat(32) },
  ],
  onboarding: {
    events: [
      { at: NOW - 70_000, userId: "uBea", kind: "step", name: "about_you", outcome: "done" },
      { at: NOW - 65_000, userId: "uBea", kind: "connect", name: "gmail", outcome: "failed", cause: "google_exchange_failed" },
      { at: NOW - 64_000, userId: "uBea", kind: "fact", name: "real_asks", value: 2 },
      // Not one of the codes: never written.
      { at: NOW - 63_000, userId: "uBea", kind: "step", name: "Tell me about you", outcome: "done" },
      { at: NOW - 62_000, userId: "uBea", kind: "note", name: "about_you", outcome: "done" },
    ],
    rungs: [{ userId: "uBea", joined: NOW - 2 * 3_600_000, now: "b", day1: null, day7: null, has: ["email", "nonsense"] }],
    cut: false,
  },
  vitals: [
    { at: NOW - 70_000, platform: "ios", kind: "start", ms: 1834, session: "0123456789abcdef" },
    { at: NOW - 69_000, platform: "ios", kind: "session", ms: null, session: "0123456789abcdef" },
  ],
  // Tex's tool calls (`usageToolCalls.js`): a call, a refusal taken off the allowed calls, an allowed failure, and a
  // row that is not one (a path for a tool name), never written.
  toolCalls: [
    { id: "turnA:1", at: NOW - 50_000, tool: "write", allowed: 1, failed: 0 },
    { id: "failB", at: NOW - 49_000, tool: "fetch", allowed: -1, failed: 0 },
    { id: "failC", at: NOW - 48_000, tool: "browse", allowed: 0, failed: 1 },
    { id: "turnA:2", at: NOW - 47_000, tool: "notes/secret.md", allowed: 1, failed: 0 },
  ],
  cut: false,
  timingsError: null,
};

/**
 * Alice's workspace with a usage source, its nine sheets owners only, and a sync object that reads `exported`.
 * `without` names sheets not made (the connector sheet is optional: a deployment that armed before it shipped).
 */
async function usageWorld({ rules = USAGE_RULES, named = "alice", exported = EXPORT, without = [] } = {}) {
  const w = await world();
  w.env.USAGE_WORKSPACE = named;
  w.reads = [];
  w.bugReads = [];
  w.toolReads = [];
  w.env.DATA_SYNC = w.data = dataNamespace({ env: w.env }, {
    now: () => w.clock.now,
    personKey: KEY,
    usageExport: async (since, bugsSince, toolsSince) => {
      w.reads.push(since);
      w.bugReads.push(bugsSince);
      w.toolReads.push(toolsSince);
      return structuredClone(exported);
    },
    openStore: (answer) => new R2Store(w.buckets.get(answer.binding.workspaceId)),
  });
  const who = w.alice;
  const ids = { about: noteId(20), activity: noteId(21), signups: noteId(22), replies: noteId(23), calls: noteId(24), bugs: noteId(25), app: noteId(26), connectors: noteId(27), onboarding: noteId(28), rungs: noteId(29), toolCalls: noteId(30), toolDays: noteId(31) };
  const files = { activity: "activity.csv", signups: "sign-ups.csv", replies: "tex-replies.csv", calls: "calls.csv", bugs: "bug-reports.csv", app: "app.csv", connectors: "connector-calls.csv", onboarding: "onboarding.csv", rungs: "rungs.csv", toolCalls: "tex-tool-calls.csv", toolDays: "tex-tool-calls-daily.csv" };
  const made = Object.entries(files).filter(([name]) => !without.includes(name));
  who.object.store.rows.put([
    { id: "d-usage", path: "data/usage", kind: "folder", at: 1 },
    { id: "f-uabout", path: "data/usage/about.md", kind: "file", at: 2, storageKey: `notes/${ids.about}.md`, noteId: ids.about, etag: "e-ua" },
    ...made.map(([name, file], i) => ({ id: `f-u${name}`, path: `data/usage/${file}`, kind: "file", at: 3 + i, storageKey: `files/${ids[name]}.csv`, noteId: ids[name], etag: `e-u${name}` })),
  ]);
  await who.object.store.objects.put(`notes/${ids.about}.md`, "---\nsource: usage\nname: Context usage\n---\n\nContext-wide activity.\n");
  for (const [name] of made) await who.bucket.put(`files/${ids[name]}.csv`, "");
  const client = workspaceClient(w.env, who.pwid);
  await client.rules.put(rules, "member");
  await client.rules.put(guestRules(rules), "guest");
  who.object.store.rows.putRules(rules);
  w.usage = { ids, sheet: async (name) => parseSheet((await (await who.bucket.get(`files/${ids[name]}.csv`))?.text()) ?? "") };
  return w;
}

test("the deployment names its usage workspace by slug, with or without @", () => {
  assert.equal(usageWorkspaceOf({ USAGE_WORKSPACE: "@Supa" }), "supa");
  assert.equal(usageWorkspaceOf({ USAGE_WORKSPACE: " supa " }), "supa");
  for (const bad of [undefined, "", "a b", "@", "x/y", 7]) assert.equal(usageWorkspaceOf({ USAGE_WORKSPACE: bad }), null);
});

test("an owner of the named workspace arms it, and its nine sheets fill, by person id only", { skip }, async () => {
  const w = await usageWorld();
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.status, 200, JSON.stringify(armed.body));
  assert.equal(armed.body.armed, true);
  assert.equal(armed.body.last.outcome, "ok");
  // The first run reads back 30 days.
  assert.equal(w.reads[0], NOW - 30 * DAY);

  const bea = await usagePersonId(KEY, "uBea");
  const activity = await w.usage.sheet("activity");
  const byId = new Map(activity.rows.map((row) => [row.id, row]));
  assert.deepEqual({ ...byId.get(`2026-11-25:${bea}`) }, { id: `2026-11-25:${bea}`, day: "2026-11-25", person: bea, texted: "1", wrote: "0", called: "0", active: "1", returning: "0" });
  assert.deepEqual({ ...byId.get("2026-11-25:aaaaaaaaaaaaaaaa") }, { id: "2026-11-25:aaaaaaaaaaaaaaaa", day: "2026-11-25", person: "aaaaaaaaaaaaaaaa", texted: "0", wrote: "0", called: "1", active: "0", returning: "0" });
  const signups = await w.usage.sheet("signups");
  assert.deepEqual(signups.rows.map((row) => ({ ...row })), [{ person: bea, day: "2026-11-25", channel: "", day1_active: "1", ref: "" }]);
  const replies = await w.usage.sheet("replies");
  assert.deepEqual(replies.rows.map((row) => [row.kind, row.seconds, row.answered]).sort(), [["one", "", "0"], ["one", "4.2", "1"]]);
  const calls = await w.usage.sheet("calls");
  assert.deepEqual(calls.rows.map((row) => [row.tool, row.ms, row.ok, row.client, row.weight]), [["orient", "540", "1", "Claude", "2"]]);
  const connectors = await w.usage.sheet("connectors");
  assert.deepEqual(connectors.columns.map((column) => column.name), ["id", "at", "tool", "action", "ok", "cause", "client", "surface", "weight"]);
  assert.deepEqual(
    connectors.rows.map((row) => [row.tool, row.action, row.ok, row.cause, row.client, row.surface, row.weight]).sort(),
    [["send", "calendar", "1", "held", "Tex", "tex", "3"], ["send", "email", "0", "refused", "Claude", "mcp", "1"]],
  );
  const app = await w.usage.sheet("app");
  assert.deepEqual(app.columns.map((column) => column.name), ["id", "at", "platform", "kind", "ms", "session"]);
  assert.deepEqual(app.rows.map((row) => [row.kind, row.platform, row.ms]), [["start", "ios", "1834"], ["session", "ios", ""]]);
  const bugs = await w.usage.sheet("bugs");
  assert.deepEqual(bugs.columns.map((column) => column.name), ["reference", "filed", "person", "channel", "status", "answered"]);
  assert.deepEqual(bugs.rows.map((row) => ({ ...row })), [
    { reference: "a".repeat(32), filed: new Date(NOW - 90_000).toISOString().replace(/\.\d{3}Z$/, "Z"), person: bea, channel: "tex", status: "open", answered: "" },
    { reference: "b".repeat(32), filed: new Date(NOW - 80_000).toISOString().replace(/\.\d{3}Z$/, "Z"), person: bea, channel: "app", status: "open", answered: "" },
  ]);
  assert.equal(w.bugReads[0], NOW - 30 * DAY);
  // Tex onboarding: one row per event by its codes, and one rung row per person; anything not a code is not written.
  const onboarding = await w.usage.sheet("onboarding");
  assert.deepEqual(onboarding.columns.map((column) => column.name), ["id", "at", "person", "kind", "name", "outcome", "cause", "value"]);
  assert.deepEqual(
    onboarding.rows.map((row) => [row.person, row.kind, row.name, row.outcome, row.cause, row.value]),
    [[bea, "step", "about_you", "done", "", ""], [bea, "connect", "gmail", "failed", "google_exchange_failed", ""], [bea, "fact", "real_asks", "", "", "2"]],
  );
  const rungs = await w.usage.sheet("rungs");
  assert.deepEqual(rungs.rows.map((row) => ({ ...row })), [
    { person: bea, day: "2026-11-25", rung: "b", day1: "", day7: "", habit: "0", calendar: "0", email: "1", checkins: "0", connectors: "0", logins: "0", knows_context: "0" },
  ]);

  // No account id reaches a sheet.
  for (const name of Object.keys(USAGE_SHEETS)) {
    const text = (await (await w.alice.bucket.get(`files/${w.usage.ids[name]}.csv`)).text());
    assert.equal(text.includes("uBea"), false, name);
  }
  // A later run reads back two days, and keeps the flags it already has.
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  assert.equal(w.reads.at(-1), NOW + 3_600_000 - 2 * DAY);
  const again = await w.usage.sheet("activity");
  assert.equal(again.rows.length, activity.rows.length);
  // The bug sheet has rows now, so it reads back two days too.
  assert.equal(w.bugReads.at(-1), NOW + 3_600_000 - 2 * DAY);
});

test("a test user's rows leave every sheet, the ones written before they were marked included (Dev, 2026-12-07)", { skip }, async () => {
  let exported = EXPORT;
  const w = await usageWorld();
  w.env.DATA_SYNC = w.data = dataNamespace({ env: w.env }, {
    now: () => w.clock.now,
    personKey: KEY,
    usageExport: async () => structuredClone(exported),
    openStore: (answer) => new R2Store(w.buckets.get(answer.binding.workspaceId)),
  });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body));
  const bea = await usagePersonId(KEY, "uBea");
  assert.ok((await w.usage.sheet("signups")).rows.some((row) => row.person === bea));
  // Bea is marked a test user: the next export names her only in testPeople, and her rows already written go.
  exported = { ...EXPORT, texts: [], signups: [], bugs: [], onboarding: { events: [], rungs: [], cut: false }, testPeople: ["uBea"] };
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  for (const name of Object.keys(USAGE_SHEETS)) {
    const sheet = await w.usage.sheet(name);
    for (const row of sheet.rows) {
      assert.notEqual(row.person, bea, name);
      assert.equal(String(row.id ?? "").endsWith(bea), false, name);
    }
  }
  // Everyone else stays.
  assert.ok((await w.usage.sheet("activity")).rows.some((row) => row.person === "aaaaaaaaaaaaaaaa"));
  assert.equal((await w.usage.sheet("calls")).rows.length, 1);
});

test("a bug's status and answer are the team's: a run adds it as open and unanswered and never writes over them", { skip }, async () => {
  const w = await usageWorld();
  await arm(w, w.alice, "data/usage/about.md");
  const key = `files/${w.usage.ids.bugs}.csv`;
  const text = await (await w.alice.bucket.get(key)).text();
  await w.alice.bucket.put(key, text.replace(/open,(\r?\n|$)/, "fixed in #1,2026-11-25T12:00:00Z$1"));
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const bugs = await w.usage.sheet("bugs");
  assert.deepEqual(bugs.rows.map((row) => [row.reference.slice(0, 1), row.status, row.answered]), [["a", "fixed in #1", "2026-11-25T12:00:00Z"], ["b", "open", ""]]);
});

test("a bug's answered fills itself once a reply reached the person, only while the cell is empty", { skip }, async () => {
  const exported = structuredClone(EXPORT);
  const w = await usageWorld({ exported });
  await arm(w, w.alice, "data/usage/about.md");
  const key = `files/${w.usage.ids.bugs}.csv`;
  // The team typed an answer on `a` by hand; `b` has none.
  const text = await (await w.alice.bucket.get(key)).text();
  await w.alice.bucket.put(key, text.replace(/open,(\r?\n|$)/, "open,2026-11-25T12:00:00Z$1"));
  for (const bug of exported.bugs) bug.answeredAt = NOW + 60_000;
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const stamped = new Date(NOW + 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  let bugs = await w.usage.sheet("bugs");
  assert.deepEqual(bugs.rows.map((row) => [row.reference.slice(0, 1), row.status, row.answered]), [["a", "open", "2026-11-25T12:00:00Z"], ["b", "open", stamped]]);
  // A later run never moves a filled answer, even when the export says otherwise.
  for (const bug of exported.bugs) bug.answeredAt = NOW + 120_000;
  w.clock.now = NOW + 7_200_000;
  await dataObject(w, "pAlice").instance.alarm();
  bugs = await w.usage.sheet("bugs");
  assert.deepEqual(bugs.rows.map((row) => row.answered), ["2026-11-25T12:00:00Z", stamped]);
});

test("a bug-reports sheet made before the answered column gains it, empty, and keeps the team's status", { skip }, async () => {
  const w = await usageWorld();
  const filed = new Date(NOW - 90_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  await w.alice.bucket.put(`files/${w.usage.ids.bugs}.csv`, ["reference,filed:date,person,channel,status", `${"a".repeat(32)},${filed},aaaaaaaaaaaaaaaa,tex,triaged`, ""].join("\n"));
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body));
  const bugs = await w.usage.sheet("bugs");
  assert.deepEqual(bugs.columns.map((column) => column.name), ["reference", "filed", "person", "channel", "status", "answered"]);
  const a = bugs.rows.find((row) => row.reference === "a".repeat(32));
  assert.deepEqual([a.status, a.answered], ["triaged", ""]);
});

test("a bug row is a reference, a time, a person id and a channel: nothing else gets in", async () => {
  const rows = await usageRows(
    {
      bugs: [
        { at: NOW, userId: "uBea", channel: "tex-group", reference: "c".repeat(32) },
        { at: NOW, userId: "uBea", channel: "content", reference: "d".repeat(32) },
        { at: NOW, userId: "uBea", channel: "agent", reference: "the printer is on fire" },
        { at: NOW, userId: "bad id with spaces", channel: "app", reference: "e".repeat(32) },
        { at: "yesterday", userId: "uBea", channel: "app", reference: "f".repeat(32) },
        { at: NOW, userId: "uBea", channel: "agent", reference: "0".repeat(32), message: "secret words" },
        { at: NOW, userId: "uBea", channel: "app", reference: "1".repeat(32), answeredAt: NOW + 1000 },
        { at: NOW, userId: "uBea", channel: "app", reference: "2".repeat(32), answeredAt: NOW - 1000 },
      ],
    },
    { key: KEY, held: { activity: new Map(), signups: new Map() }, now: NOW },
  );
  assert.deepEqual(rows.bugs.map((row) => [row.reference.slice(0, 1), row.channel]), [["c", "tex-group"], ["0", "agent"], ["1", "app"], ["2", "app"]]);
  // An answer is a time after the report; one before it is no answer.
  assert.deepEqual(rows.bugs.map((row) => row.answered), ["", "", new Date(NOW + 1000).toISOString().replace(/\.\d{3}Z$/, "Z"), ""]);
  assert.equal(JSON.stringify(rows.bugs).includes("secret"), false);
  assert.equal(JSON.stringify(rows.bugs).includes("uBea"), false);
});

test("only the workspace the deployment names can turn it on, and only its owners", { skip }, async () => {
  const elsewhere = await usageWorld({ named: "supa" });
  const refused = await arm(elsewhere, elsewhere.alice, "data/usage/about.md");
  assert.equal(refused.status, 400);
  assert.equal(elsewhere.reads.length, 0);
  assert.equal(JSON.stringify(refused.body).includes("supa"), false);

  const unnamed = await usageWorld({ named: "" });
  assert.equal((await arm(unnamed, unnamed.alice, "data/usage/about.md")).status, 400);

  const editor = await usageWorld();
  await roleOf(editor, editor.alice, "editor");
  // An editor can't read an owners-only folder at all, so to them the source is not there.
  const asEditor = await arm(editor, editor.alice, "data/usage/about.md");
  assert.equal(asEditor.status, 404);
  assert.equal(editor.reads.length, 0);
});

test("a sheet anyone but owners can open stops the source before anything is read", { skip }, async () => {
  // The folder left at the Data folder's team setting.
  const team = await usageWorld({ rules: RULES });
  const armed = await arm(team, team.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "stopped");
  assert.match(armed.body.last.said, /more than this workspace's owners/);
  assert.equal(team.reads.length, 0);

  // One sheet held for a named person: private to members, a token of its own to guests.
  const listed = await usageWorld({ rules: { ...USAGE_RULES, notes: [...USAGE_RULES.notes, { path: "data/usage/calls.csv", visibility: "private" }] } });
  const client = workspaceClient(listed.env, listed.alice.pwid);
  const guest = guestRules(USAGE_RULES);
  await client.rules.put({ ...guest, notes: [...guest.notes, { path: "data/usage/calls.csv", visibility: "people:0123" }] }, "guest");
  const stoppedListed = await arm(listed, listed.alice, "data/usage/about.md");
  assert.equal(stoppedListed.body.last.outcome, "stopped");
  assert.equal(listed.reads.length, 0);
});

test("a connector-calls sheet anyone but owners can open stops the source before anything is read", { skip }, async () => {
  // Team-visible to members: the connector sheet itself, under an otherwise owners-only folder.
  const team = await usageWorld({ rules: { ...USAGE_RULES, notes: [...USAGE_RULES.notes, { path: "data/usage/connector-calls.csv", visibility: "team" }] } });
  const open = await arm(team, team.alice, "data/usage/about.md");
  assert.equal(open.body.last.outcome, "stopped");
  assert.match(open.body.last.said, /more than this workspace's owners/);
  assert.equal(team.reads.length, 0);

  // Held for a named person: private to members, a token of its own to guests (as the calls sheet above).
  const listed = await usageWorld({ rules: { ...USAGE_RULES, notes: [...USAGE_RULES.notes, { path: "data/usage/connector-calls.csv", visibility: "private" }] } });
  const client = workspaceClient(listed.env, listed.alice.pwid);
  const guest = guestRules(USAGE_RULES);
  await client.rules.put({ ...guest, notes: [...guest.notes, { path: "data/usage/connector-calls.csv", visibility: "people:0123" }] }, "guest");
  const stoppedListed = await arm(listed, listed.alice, "data/usage/about.md");
  assert.equal(stoppedListed.body.last.outcome, "stopped");
  assert.equal(listed.reads.length, 0);
});

test("a missing connector-calls sheet is skipped and said so; the other eight still fill", { skip }, async () => {
  const w = await usageWorld({ without: ["connectors"] });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.status, 200, JSON.stringify(armed.body));
  assert.equal(armed.body.last.outcome, "ok");
  assert.match(armed.body.last.said, /connector-calls\.csv is missing, so connector calls weren't written\. Make it with the columns id, at, tool, action, ok, cause, client, surface, weight, owners only, or press Sync now\./);
  assert.equal(w.reads.length, 1);
  assert.equal((await w.usage.sheet("calls")).rows.length, 1);
  assert.equal((await w.usage.sheet("activity")).rows.length > 0, true);
  assert.equal(await w.alice.bucket.get(`files/${noteId(27)}.csv`), null);
});

test("a missing connector-calls sheet whose path is listed for a named person still stops the source", { skip }, async () => {
  // The optional sheet is skipped, but its path is checked owners only before anything is read.
  const w = await usageWorld({ without: ["connectors"] });
  const client = workspaceClient(w.env, w.alice.pwid);
  const guest = guestRules(USAGE_RULES);
  await client.rules.put({ ...guest, notes: [...guest.notes, { path: "data/usage/connector-calls.csv", visibility: "people:0123" }] }, "guest");
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "stopped");
  assert.match(armed.body.last.said, /more than this workspace's owners/);
  assert.equal(w.reads.length, 0);
});

test("a connector row is a tool, an action, a time, one of the fixed causes, a product name and a surface: nothing else gets in", async () => {
  const rows = await usageRows(
    {
      connectors: [
        { at: NOW, tool: "send", action: "email", ok: false, cause: "Permission denied: alice@example.com", client: "Claude", surface: "mcp", ms: 5, weight: 1 },
        { at: NOW, tool: "send", action: "calendar", ok: true, cause: "held", client: "Tex", surface: "tex", ms: 9, weight: 2 },
        { at: NOW, tool: "../x", action: "email", ok: true, cause: "", client: "", surface: "mcp", ms: 5, weight: 1 },
        { at: NOW, tool: "send", action: "email", ok: true, cause: "", client: "", surface: "door", ms: 5, weight: 1 },
        { at: NOW, tool: "send", action: "email", ok: true, cause: "", client: "", surface: "mcp", ms: 5, weight: 1, message: "secret words" },
        { at: NOW, tool: "send", action: "email", ok: true, cause: "", client: "<b>secret</b>", surface: "mcp", ms: 5, weight: 1 },
      ],
    },
    { key: KEY, held: { activity: new Map(), signups: new Map() }, now: NOW },
  );
  assert.deepEqual(
    rows.connectors.map((row) => [row.tool, row.action, row.ok, row.cause, row.client, row.surface, row.weight]),
    [
      ["send", "email", "0", "other", "Claude", "mcp", "1"],
      ["send", "calendar", "1", "held", "Tex", "tex", "2"],
      ["send", "email", "1", "", "", "mcp", "1"],
      ["send", "email", "1", "", "", "mcp", "1"],
    ],
  );
  assert.deepEqual(Object.keys(rows.connectors[0]).sort(), ["action", "at", "cause", "client", "id", "ok", "surface", "tool", "weight"]);
  const dumped = JSON.stringify(rows.connectors);
  assert.equal(dumped.includes("alice@example.com"), false);
  assert.equal(dumped.includes("secret"), false);
});

test("an owner who stops being one stops the source at its next run", { skip }, async () => {
  const w = await usageWorld();
  await arm(w, w.alice, "data/usage/about.md");
  await roleOf(w, w.alice, "editor");
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const kept = (await dataObject(w, "pAlice").storage.get("sources"))[w.usage.ids.about];
  assert.equal(kept.stopped, true);
  assert.equal(w.reads.length, 1);
});

test("returning means active on another day in the 7 before; a day-1 mark is never taken back", async () => {
  const held = {
    activity: new Map([["2026-11-17:bbbbbbbbbbbbbbbb", { id: "2026-11-17:bbbbbbbbbbbbbbbb", day: "2026-11-17", person: "bbbbbbbbbbbbbbbb", texted: "1", wrote: "0", called: "0" }]]),
    signups: new Map([["cccccccccccccccc", { person: "cccccccccccccccc", day: "2026-01-01", channel: "invite", day1_active: "1" }]]),
  };
  const rows = await usageRows(
    {
      activity: [{ day: "2026-11-25", person: "bbbbbbbbbbbbbbbb", wrote: true, called: false }, { day: "2026-11-24", person: "bbbbbbbbbbbbbbbb", wrote: true, called: false }, { day: "nope", person: "not-a-mac", wrote: true }],
      texts: [],
      signups: [],
      calls: [],
      replies: [],
    },
    { key: KEY, held, now: NOW },
  );
  const of = (day) => rows.activity.find((row) => row.day === day && row.person === "bbbbbbbbbbbbbbbb");
  assert.equal(of("2026-11-17").returning, "0");
  assert.equal(of("2026-11-24").returning, "1");
  assert.equal(of("2026-11-25").returning, "1");

  // A day with only an AI client's call is not active, so it neither returns nor makes a later day return: the share
  // Returning users reads never passes 100% (it read 150% when a call-only day counted as returning).
  const calls = await usageRows(
    {
      activity: [
        { day: "2026-11-25", person: "dddddddddddddddd", wrote: false, called: true },
        { day: "2026-11-25", person: "eeeeeeeeeeeeeeee", wrote: true, called: false },
        { day: "2026-11-24", person: "eeeeeeeeeeeeeeee", wrote: false, called: true },
      ],
    },
    { key: KEY, held: { activity: new Map([["2026-11-20:dddddddddddddddd", { id: "2026-11-20:dddddddddddddddd", day: "2026-11-20", person: "dddddddddddddddd", texted: "1", wrote: "0", called: "0" }]]), signups: new Map() }, now: NOW },
  );
  const on = (day, person) => calls.activity.find((row) => row.day === day && row.person === person);
  assert.equal(on("2026-11-25", "dddddddddddddddd").returning, "0");
  assert.equal(on("2026-11-25", "eeeeeeeeeeeeeeee").returning, "0");
  const today = calls.activity.filter((row) => row.day === "2026-11-25");
  assert.ok(today.filter((row) => row.returning === "1").length <= today.filter((row) => row.active === "1").length);
  assert.equal(rows.activity.some((row) => row.person === "not-a-mac"), false);
  const old = await usageRows({ signups: [{ at: Date.parse("2026-01-01T10:00:00Z"), userId: "uOld" }] }, { key: KEY, held: { activity: new Map(), signups: new Map([[await usagePersonId(KEY, "uOld"), { day1_active: "1", channel: "invite" }]]) }, now: NOW });
  assert.deepEqual({ ...old.signups[0], person: "x" }, { person: "x", day: "2026-01-01", channel: "invite", day1_active: "1", ref: "" });
});

test("a person id is a MAC under its own key, never the search log's, and never the account", async () => {
  const id = await usagePersonId(KEY, "uBea");
  assert.match(id, /^[0-9a-f]{16}$/);
  const searchKey = await deriveSearchQualityKey("r".repeat(64));
  assert.notEqual(id, await searchMac(searchKey, "usage-person:uBea"));
  assert.equal(await usagePersonId(KEY, "uBea"), id);
  assert.equal(await usagePersonId(null, "uBea"), null);
  assert.equal(await usagePersonId(KEY, "bad id with spaces"), null);
});

test("a person is marked once a day per kind, and the app and Tex are not callers", async () => {
  forgetSentMarks();
  const sent = [];
  const deferred = [];
  const store = { defer: (p) => deferred.push(p) };
  const controlPlane = { reportUsage: async (events, hourly, people) => sent.push(people) };
  const env = { SEARCH_QUALITY_KEY: { idFromName: () => ({}), get: () => ({ fetch: async () => Response.json({ root: "r".repeat(64) }) }) } };
  const session = { actorUserId: "uBea" };
  const now = Date.parse("2026-11-25T10:00:00Z");
  markPersonActive(store, session, env, controlPlane, "called", now);
  markPersonActive(store, session, env, controlPlane, "called", now + 1000);
  markPersonActive(store, session, env, controlPlane, "texted", now);
  markPersonActive(store, { actorUserId: "" }, env, controlPlane, "called", now);
  await Promise.all(deferred);
  assert.equal(deferred.length, 1);

  let marked = [];
  const probe = (clientId) => {
    marked = [];
    markCaller({ actor: { clientId }, markPersonActive: (kind) => marked.push(kind) });
    return marked;
  };
  assert.deepEqual(probe("claude"), ["called"]);
  assert.deepEqual(probe("context_console"), []);
  assert.deepEqual(probe("context_texts"), []);
  assert.deepEqual(probe(""), []);
});

test("a Tex job on the person's computer is not their AI client calling", () => {
  const marked = [];
  markCaller({ actor: { clientId: "context_tex_machine_run" }, markPersonActive: (kind) => marked.push(kind) });
  assert.deepEqual(marked, []);
});

test("app vitals keep a platform, a kind, a timing's ms and the session id, and drop anything else", async () => {
  const rows = await usageRows(
    {
      vitals: [
        { at: NOW, platform: "web", kind: "load", ms: 812.4, session: "aaaaaaaaaaaaaaaa", path: "secret/note.md" },
        { at: NOW, platform: "web", kind: "error", ms: 5, session: "aaaaaaaaaaaaaaaa" },
        { at: NOW, platform: "tv", kind: "load", ms: 1, session: "bbbbbbbbbbbbbbbb" },
        { at: NOW, platform: "ios", kind: "crash", session: "bbbbbbbbbbbbbbbb" },
        { at: NOW, platform: "ios", kind: "start", ms: null, session: "bbbbbbbbbbbbbbbb" },
        { at: NOW, platform: "ios", kind: "session", session: "user_123" },
      ],
    },
    { key: KEY, held: { activity: new Map(), signups: new Map() }, now: NOW },
  );
  assert.deepEqual(rows.app.map((row) => [row.id, row.kind, row.ms]), [["aaaaaaaaaaaaaaaa:load", "load", "812"], ["aaaaaaaaaaaaaaaa:error", "error", ""]]);
  assert.equal(JSON.stringify(rows.app).includes("secret"), false);
});

test("a sign-up's channel: a real exported one fills an unknown or empty row, an empty export keeps what is held", async () => {
  const at = Date.parse("2026-11-24T10:00:00Z");
  const held = new Map([
    [await usagePersonId(KEY, "uUnknown"), { channel: "unknown", day1_active: "0" }],
    [await usagePersonId(KEY, "uEmpty"), { channel: "", day1_active: "0" }],
    [await usagePersonId(KEY, "uHand"), { channel: "social", day1_active: "0" }],
    [await usagePersonId(KEY, "uPreShip"), { channel: "unknown", day1_active: "0" }],
  ]);
  const rows = await usageRows(
    {
      signups: [
        { at, userId: "uUnknown", channel: "search" },
        { at, userId: "uEmpty", channel: "ai" },
        // A hand correction of a real channel is never written over by an export that has none.
        { at, userId: "uHand", channel: "" },
        // Nothing was captured before this shipped: the held `unknown` stays, nothing is invented.
        { at, userId: "uPreShip" },
        { at, userId: "uNew", channel: "direct" },
        // A value that is not a channel is not written.
        { at, userId: "uOdd", channel: "https://evil.example/?q=secret" },
      ],
    },
    { key: KEY, held: { activity: new Map(), signups: held }, now: NOW },
  );
  const byPerson = new Map(rows.signups.map((row) => [row.person, row.channel]));
  assert.equal(byPerson.get(await usagePersonId(KEY, "uUnknown")), "search");
  assert.equal(byPerson.get(await usagePersonId(KEY, "uEmpty")), "ai");
  assert.equal(byPerson.get(await usagePersonId(KEY, "uHand")), "social");
  assert.equal(byPerson.get(await usagePersonId(KEY, "uPreShip")), "unknown");
  assert.equal(byPerson.get(await usagePersonId(KEY, "uNew")), "direct");
  assert.equal(byPerson.get(await usagePersonId(KEY, "uOdd")), "");
});

test("the gateway's channel list is the shared classifier's", () => {
  const shared = readFileSync(new URL("../../../packages/shared/src/signupChannel.ts", import.meta.url), "utf8");
  const listed = /export const SIGNUP_CHANNELS = \[([^\]]*)\]/.exec(shared)?.[1];
  assert.ok(listed, "SIGNUP_CHANNELS is still a literal list");
  assert.deepEqual([...SIGNUP_CHANNELS], [...listed.matchAll(/"([a-z]+)"/g)].map((m) => m[1]));
});

test("a sign-up's ref token: context.lc?ref=x-contextdotlc with no referrer is kept as its own column, beside the coarse channel", async () => {
  const at = Date.parse("2026-11-30T10:00:00Z");
  const held = new Map([
    [await usagePersonId(KEY, "uHeld"), { channel: "other", day1_active: "0", ref: "x-contextdotlc" }],
    [await usagePersonId(KEY, "uOld"), { channel: "unknown", day1_active: "0" }],
  ]);
  const rows = await usageRows(
    {
      signups: [
        // The channel a tagged visit with no referrer names is `other`; the token rides beside it.
        { at, userId: "uTagged", channel: "other", ref: "x-contextdotlc" },
        // An export without a token never clears one the sheet holds.
        { at, userId: "uHeld", channel: "other" },
        // An account from before this shipped stays empty: nothing is backfilled.
        { at, userId: "uOld" },
        // Not a token: a URL, another query key, spaces. None reaches the sheet.
        { at, userId: "uUrl", channel: "other", ref: "https://evil.example/?q=secret" },
        { at, userId: "uQuery", channel: "other", ref: "x&utm_source=y" },
        { at, userId: "uSpace", channel: "other", ref: "two words" },
      ],
    },
    { key: KEY, held: { activity: new Map(), signups: held }, now: NOW },
  );
  const byPerson = new Map(rows.signups.map((row) => [row.person, row]));
  const tagged = byPerson.get(await usagePersonId(KEY, "uTagged"));
  assert.deepEqual([tagged.channel, tagged.ref], ["other", "x-contextdotlc"]);
  assert.equal(byPerson.get(await usagePersonId(KEY, "uHeld")).ref, "x-contextdotlc");
  assert.equal(byPerson.get(await usagePersonId(KEY, "uOld")).ref, "");
  for (const who of ["uUrl", "uQuery", "uSpace"]) assert.equal(byPerson.get(await usagePersonId(KEY, who)).ref, "", who);
  assert.equal(JSON.stringify(rows.signups).includes("evil"), false);
  assert.ok(USAGE_SHEETS.signups.columns.some((column) => column.name === "ref"));
  assert.deepEqual(USAGE_SHEETS.signups.added, ["ref"]);
});

test("the gateway's ref token is the shared cleaner's", () => {
  const shared = readFileSync(new URL("../../../packages/shared/src/signupChannel.ts", import.meta.url), "utf8");
  const listed = /export const REF_TOKEN = (\/.*\/);/.exec(shared)?.[1];
  assert.ok(listed, "REF_TOKEN is still a literal");
  assert.equal(String(REF_TOKEN), listed);
});

test("a sign-ups sheet made before the ref column gains it: the tagged account's token, empty for the older rows", { skip }, async () => {
  const w = await usageWorld({ exported: { ...EXPORT, signups: [{ at: NOW - 2 * 3_600_000, userId: "uBea", channel: "other", ref: "x-contextdotlc" }] } });
  await w.alice.bucket.put(`files/${w.usage.ids.signups}.csv`, ["person,day:date,channel,day1_active:number", "cccccccccccccccc,2026-11-20,unknown,0", ""].join("\n"));
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body));
  const signups = await w.usage.sheet("signups");
  assert.deepEqual(signups.columns.map((column) => column.name), ["person", "day", "channel", "day1_active", "ref"]);
  const bea = await usagePersonId(KEY, "uBea");
  const byPerson = new Map(signups.rows.map((row) => [row.person, row]));
  assert.deepEqual([byPerson.get(bea).channel, byPerson.get(bea).ref], ["other", "x-contextdotlc"]);
  assert.equal(byPerson.get("cccccccccccccccc").ref, "");
});

test("the onboarding sheets' capability columns are the control plane's catalog", () => {
  const source = readFileSync(new URL("../../convex/functions/lib/texOnboarding.ts", import.meta.url), "utf8");
  const listed = source.match(/export const CAPABILITIES = \[([^\]]*)\]/)?.[1] ?? "";
  assert.deepEqual([...listed.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]), [...ONBOARDING_CAPABILITIES]);
  assert.deepEqual(USAGE_SHEETS.rungs.columns.slice(5).map((column) => column.name), [...ONBOARDING_CAPABILITIES]);
});

test("missing onboarding sheets are skipped and said so; the others still fill", { skip }, async () => {
  const w = await usageWorld({ without: ["onboarding", "rungs"] });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body));
  assert.match(armed.body.last.said, /onboarding\.csv is missing, so onboarding events weren't written\./);
  assert.match(armed.body.last.said, /rungs\.csv is missing, so rungs weren't written\./);
  assert.equal((await w.usage.sheet("calls")).rows.length, 1);
});

/** A calls.csv text of `count` rows, each `ageDays` old. */
function callsSheet(count, ageDays) {
  const at = new Date(NOW - ageDays * DAY).toISOString().replace(/\.\d{3}Z$/, "Z");
  const lines = ["id,at,tool,ms,ok,client,weight"];
  for (let i = 0; i < count; i += 1) lines.push(`${NOW - ageDays * DAY}:orient:${i},${at},orient,${i},1,Claude,1`);
  return `${lines.join("\n")}\n`;
}

test("a calls sheet past the 50,000-row cap is held back and named; bug-reports.csv still fills and its routing runs", { skip }, async () => {
  // 2026-12-04 to 12-08: calls.csv passed the cap, and the run stopped at it, so bug-reports.csv (after it) and the
  // routing of its asks wrote nothing for four days.
  const w = await usageWorld();
  w.env.CONTEXT_BUG_ROUTING = "on";
  // The workspace object's plan, recorded: what reaches it is what the routing read from bug-reports.csv.
  const planned = [];
  for (const { store } of w.ns.objects.values()) {
    store.bugRoutes = {
      plan: (fields) => (planned.push(fields), { served: true, lines: [], answered: [] }),
      failed: () => ({ ok: true }),
    };
  }
  await w.alice.bucket.put(`files/${w.usage.ids.calls}.csv`, callsSheet(50_000, 1));
  const logged = [];
  const log = console.log;
  console.log = (line, ...rest) => {
    logged.push(String(line));
    log(line, ...rest);
  };
  let armed;
  try {
    armed = await arm(w, w.alice, "data/usage/about.md");
  } finally {
    console.log = log;
  }
  assert.equal(armed.body.last.outcome, "failed", JSON.stringify(armed.body.last));
  assert.match(armed.body.last.said, /The other sheets were written, but data\/usage\/calls\.csv would pass 50,000 rows, so nothing was written\./);
  assert.equal((await w.usage.sheet("calls")).rows.length, 50_000, "the held-back sheet is left as it was, never cut short");
  assert.deepEqual((await w.usage.sheet("bugs")).rows.map((row) => row.reference), ["a".repeat(32), "b".repeat(32)]);
  assert.equal((await w.usage.sheet("rungs")).rows.length, 1, "a sheet after it is written too");
  assert.deepEqual(planned.flatMap((fields) => fields.reports.map((report) => report.ref)), ["a".repeat(32), "b".repeat(32)], "the bug reports' routing still ran");
  assert.ok(logged.some((line) => /"event":"bug_routing_done"/.test(line)), logged.join("\n"));
});

test("calls.csv keeps 8 days, so a sheet the old 14 days filled past the cap fits again", { skip }, async () => {
  assert.equal(USAGE_SHEETS.calls.keepDays, 8);
  const w = await usageWorld();
  await w.alice.bucket.put(`files/${w.usage.ids.calls}.csv`, callsSheet(50_000, 10));
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body.last));
  assert.deepEqual((await w.usage.sheet("calls")).rows.map((row) => row.tool), ["orient"], "rows older than 8 days age out; this run's row is kept");
});

/** An activity.csv text with one row on each of `days` (ISO dates). */
const activitySheet = (days, names = USAGE_SHEETS.activity.columns.map((column) => column.name)) =>
  [names.join(","), ...days.map((day) => names.map((name) => ({ id: `${day}:p`, day, person: "p" })[name] ?? "0").join(","))].join("\n") + "\n";

test("a run reads back past two days when the sync missed some: from the last good sync, the newest row or a gap", () => {
  const now = Date.parse("2026-12-08T15:00:00Z");
  const [at, days] = [(iso) => Date.parse(iso), (...list) => list];
  // Every day present: the plain two days.
  assert.equal(usageReadsSince({ now, activityDays: days("2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08") }), now - 2 * DAY);
  // The newest row 4 days old: from that day.
  assert.equal(usageReadsSince({ now, activityDays: days("2026-12-03", "2026-12-04") }), at("2026-12-04T00:00:00Z"));
  // A good run wrote past a gap (12-05 missing): from the day before it, so a part-written 12-04 is read whole.
  assert.equal(usageReadsSince({ now, activityDays: days("2026-12-03", "2026-12-04", "2026-12-06", "2026-12-07", "2026-12-08") }), at("2026-12-04T00:00:00Z"));
  // A sheet that starts later is not a gap.
  assert.equal(usageReadsSince({ now, activityDays: days("2026-12-06", "2026-12-07", "2026-12-08") }), now - 2 * DAY);
  // The last good sync, an hour's overlap.
  assert.equal(usageReadsSince({ now, syncedAt: at("2026-12-04T23:37:00Z"), activityDays: days("2026-12-07", "2026-12-08") }), at("2026-12-04T22:37:00Z"));
  // Never more than 30 days, nor a gap older than that.
  assert.equal(usageReadsSince({ now, syncedAt: now - 90 * DAY }), now - 30 * DAY);
  assert.equal(usageReadsSince({ now, activityDays: days("2026-09-01", "2026-12-08") }), now - 2 * DAY);
});

test("a sheet whose newest row is 4 days old reads back to it, so the gap fills", { skip }, async () => {
  const w = await usageWorld();
  const day = (n) => new Date(NOW - n * DAY).toISOString().slice(0, 10);
  await w.alice.bucket.put(`files/${w.usage.ids.activity}.csv`, activitySheet([day(5), day(4)]));
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  assert.equal(w.reads.at(-1), Date.parse(`${day(4)}T00:00:00Z`), "the read reaches the newest row's day, not two days");
});

test("Tex's tool calls fill tex-tool-calls.csv, read from two hours before its newest row; whole days go in the daily snapshot", { skip }, async () => {
  const exported = structuredClone(EXPORT);
  const w = await usageWorld({ exported });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body.last));
  // An empty sheet reads a day and two hours: the 24-hour metric is whole from the first run.
  assert.equal(w.toolReads[0], NOW - DAY - 2 * 3_600_000);
  const calls = await w.usage.sheet("toolCalls");
  assert.deepEqual(calls.columns.map((column) => column.name), ["id", "at", "tool", "allowed", "failed"]);
  assert.deepEqual(calls.rows.map((row) => [row.id, row.tool, row.allowed, row.failed]), [["turnA:1", "write", "1", "0"], ["failB", "fetch", "-1", "0"], ["failC", "browse", "0", "1"]], "a row whose tool is not a name is not written");
  assert.equal(calls.rows[0].at, new Date(NOW - 50_000).toISOString(), "to the millisecond");
  // Only today so far: nothing whole to snapshot.
  assert.deepEqual((await w.usage.sheet("toolDays")).rows, []);

  // Two days on, a run reads from two hours before the newest row it holds (failC; the unwritten row doesn't count).
  exported.toolCalls = [
    { id: "turnD:0", at: NOW + DAY, tool: "write", allowed: 1, failed: 0 },
    { id: "turnD:1", at: NOW + DAY + 1000, tool: "browse", allowed: 1, failed: 0 },
    { id: "failE", at: NOW + DAY + 2000, tool: "browse", allowed: 0, failed: 1 },
    { id: "turnF:0", at: NOW + 2 * DAY - 1000, tool: "write", allowed: 1, failed: 0 },
  ];
  w.clock.now = NOW + 2 * DAY;
  await dataObject(w, "pAlice").instance.alarm();
  assert.equal(w.toolReads.at(-1), NOW - 48_000 - 2 * 3_600_000);
  // The first day may have begun before the rows and today isn't over: only the whole day between is written.
  assert.deepEqual((await w.usage.sheet("toolDays")).rows.map((row) => ({ ...row })), [{ day: "2026-11-26", allowed_calls: "2", allowed_failed: "1", failure_rate: "0.5" }]);
  assert.equal((await w.usage.sheet("toolCalls")).rows.length, 7);
});

test("a deployment without the tool sheets never asks for Tex's tool calls, and says the sheets are missing", { skip }, async () => {
  const w = await usageWorld({ without: ["toolCalls", "toolDays"] });
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body.last));
  assert.equal(w.toolReads[0], undefined);
  assert.match(armed.body.last.said, /tex-tool-calls\.csv is missing, so Tex's tool calls weren't written\./);
});
