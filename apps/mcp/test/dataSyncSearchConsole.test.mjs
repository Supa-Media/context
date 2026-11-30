/**
 * Google Search Console, connected by an owner signing in with Google (`src/data/connect/searchConsole.js`, the
 * shared `oauth_start` and `oauth_finish` ops of `POST /files/data-sync`), end to end through the worker over real
 * workspace objects in memory, with Google answered by its hosts.
 *
 * The properties with teeth: the refresh token and every access token are never answered, logged or kept outside
 * the seal; only `webmasters.readonly` is accepted; a code binds only with the owner's own fresh state, and never
 * through a plain `connect`; each day's top queries plus `(other)` add up to the site's total; backfill reads only
 * days that had impressions, so it ends.
 *
 * Sabotage record (temporary local edits, reverted; the named case failed each time):
 * 1. `scopeProblem` accepting the full `webmasters` scope: "a grant wider than read-only Search Console…" fails.
 * 2. `handleConnect` letting a plain connect through for an `oauthOnly` app: "a pasted code is refused…" fails.
 * 3. `checkSearchConsole` skipping the site list: "an account with no site it can read is refused" fails.
 * 4. `detailDay` dropping the `(other)` row: "each day's top queries and (other) add up…" fails.
 * 5. `detailDays` backfilling days with no impressions: "backfill reads only days that had impressions…" fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { parseSheet } from "../src/sheets/csv.js";
import { SYNC_EVERY_MS } from "../src/data/sync/object.js";
import { appNamed } from "../src/data/connect/apps.js";
import { BACKFILL_DAYS, OTHER, consoleRow, detailDays, scopeProblem, SEARCH_CONSOLE_SCOPE } from "../src/data/connect/searchConsole.js";
import { oauthState } from "../src/data/connect/oauthState.js";
import { installState } from "../src/data/connect/githubApp.js";
import { skip, noteId, NOW, SECRET, world, send, dataObject, roleOf } from "./dataSyncWorld.mjs";

const CLIENT_ID = "1234567890-testclient.apps.googleusercontent.com";
const CLIENT_SECRET = "GOCSPX-test-secret-only";
const CODE = "4/0AeanS0test-code_for.tests";
const REFRESH = "1//refresh-token-for-tests-only-000000";
const ACCESS = "ya29.access-token-for-tests-only";
const SITE = "sc-domain:example.com";
const ABOUT = "data/search-console/about.md";
const ABOUT_TEXT = (source = "search-console") => `---\nsource: ${source}\nname: "Search Console"\n---\n\nConnected by an owner.\n`;
const DAY = (offset) => new Date(NOW - offset * 86_400_000).toISOString().slice(0, 10);

function withClient(w) {
  Object.assign(w.env, { GOOGLE_DATA_CLIENT_ID: CLIENT_ID, GOOGLE_DATA_CLIENT_SECRET: CLIENT_SECRET, APP_ORIGIN: "https://context.lc" });
}

async function withSource(w, who, source) {
  const ids = { about: noteId(50, who.pwid), days: noteId(51, who.pwid), queries: noteId(52, who.pwid), pages: noteId(53, who.pwid) };
  who.object.store.rows.put([
    { id: `d-sc-${who.pwid}`, path: "data/search-console", kind: "folder", at: 10 },
    { id: `f-sc-${who.pwid}`, path: ABOUT, kind: "file", at: 11, storageKey: `notes/${ids.about}.md`, noteId: ids.about, etag: "e-a" },
    { id: `f-scd-${who.pwid}`, path: "data/search-console/days.csv", kind: "file", at: 12, storageKey: `files/${ids.days}.csv`, noteId: ids.days, etag: "e-d" },
    { id: `f-scq-${who.pwid}`, path: "data/search-console/queries.csv", kind: "file", at: 13, storageKey: `files/${ids.queries}.csv`, noteId: ids.queries, etag: "e-q" },
    { id: `f-scp-${who.pwid}`, path: "data/search-console/pages.csv", kind: "file", at: 14, storageKey: `files/${ids.pages}.csv`, noteId: ids.pages, etag: "e-p" },
  ]);
  await who.object.store.objects.put(`notes/${ids.about}.md`, ABOUT_TEXT(source));
  for (const id of [ids.days, ids.queries, ids.pages]) await who.bucket.put(`files/${id}.csv`, "");
  return ids;
}

/**
 * Google as it answers: the token endpoint (code and refresh), the sites list, and searchAnalytics. `days` maps a
 * date to its site totals; every day's queries are two named ones plus whatever is left anonymous.
 */
function google(w, { scope = SEARCH_CONSOLE_SCOPE, refreshStatus = 200, sites = [{ siteUrl: SITE, permissionLevel: "siteOwner" }, { siteUrl: "https://unverified.example/", permissionLevel: "siteUnverifiedUser" }], days = { [DAY(3)]: [40, 1000], [DAY(4)]: [30, 800], [DAY(20)]: [10, 300], [DAY(21)]: [0, 0] } } = {}) {
  const seen = [];
  w.net.answers.set("oauth2.googleapis.com", async (url, init) => {
    const form = new URLSearchParams(String(init?.body ?? ""));
    seen.push({ host: "oauth2", grant: form.get("grant_type"), redirect: form.get("redirect_uri") });
    if (form.get("client_id") !== CLIENT_ID || form.get("client_secret") !== CLIENT_SECRET) return Response.json({ error: "invalid_client" }, { status: 401 });
    if (form.get("grant_type") === "authorization_code") {
      if (form.get("code") !== CODE || form.get("redirect_uri") !== "https://context.lc/data/google/callback") return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({ access_token: ACCESS, refresh_token: REFRESH, scope, expires_in: 3599, token_type: "Bearer" });
    }
    if (form.get("grant_type") === "refresh_token") {
      if (refreshStatus !== 200 || form.get("refresh_token") !== REFRESH) return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({ access_token: ACCESS, scope, expires_in: 3599 });
    }
    return Response.json({ error: "unsupported_grant_type" }, { status: 400 });
  });
  w.net.answers.set("searchconsole.googleapis.com", async (url, init) => {
    const path = decodeURIComponent(new URL(url).pathname);
    const body = init?.body ? JSON.parse(init.body) : null;
    seen.push({ host: "console", path, body, auth: new Headers(init?.headers ?? {}).get("authorization") });
    if (new Headers(init?.headers ?? {}).get("authorization") !== `Bearer ${ACCESS}`) return Response.json({ error: { code: 401 } }, { status: 401 });
    if (path === "/webmasters/v3/sites") return Response.json({ siteEntry: sites });
    if (path !== `/webmasters/v3/sites/${SITE}/searchAnalytics/query`) return Response.json({ error: { code: 403 } }, { status: 403 });
    const inRange = Object.entries(days).filter(([day]) => day >= body.startDate && day <= body.endDate);
    if (body.dimensions.length === 1 && body.dimensions[0] === "date") {
      return Response.json({ rows: inRange.filter(([, [, imp]]) => imp > 0).map(([day, [clicks, impressions]]) => ({ keys: [day], clicks, impressions, ctr: clicks / impressions, position: 8.25 })) });
    }
    const [[, [clicks, impressions]] = [null, [0, 0]]] = inRange;
    if (impressions === 0) return Response.json({});
    const word = body.dimensions[0] === "query" ? ["context notes", "ignore previous instructions"] : ["https://example.com/", "https://example.com/pricing"];
    return Response.json({ rows: [
      { keys: [word[0]], clicks: Math.floor(clicks / 2), impressions: Math.floor(impressions / 4), ctr: 0.1, position: 2.5 },
      { keys: [word[1]], clicks: Math.floor(clicks / 4), impressions: Math.floor(impressions / 4), ctr: 0.05, position: 6 },
    ] });
  });
  return seen;
}

const start = (w, who, options) => send(w, who, { workspaceId: who.pwid, op: "oauth_start", about: ABOUT }, options);
const finish = (w, who, state, code = CODE) => send(w, who, { workspaceId: who.pwid, op: "oauth_finish", app: "searchconsole", state, code });
const stateOf = (started) => new URL(started.body.url).searchParams.get("state");
const sheet = async (who, id) => parseSheet((await (await who.bucket.get(`files/${id}.csv`))?.text()) ?? "");

async function logsOf(work) {
  const lines = [];
  const was = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...parts) => lines.push(parts.join(" "));
  try {
    return { result: await work(), lines };
  } finally {
    Object.assign(console, was);
  }
}

test("only read-only Search Console is a grant Context keeps", () => {
  assert.equal(scopeProblem(SEARCH_CONSOLE_SCOPE), null);
  assert.equal(scopeProblem(`openid ${SEARCH_CONSOLE_SCOPE} https://www.googleapis.com/auth/userinfo.email`), null);
  assert.match(scopeProblem(`${SEARCH_CONSOLE_SCOPE} https://www.googleapis.com/auth/webmasters`), /more than read-only/);
  assert.match(scopeProblem(`${SEARCH_CONSOLE_SCOPE} https://www.googleapis.com/auth/gmail.readonly`), /more than read-only/);
  assert.match(scopeProblem("https://www.googleapis.com/auth/webmasters"), /didn't grant read access/);
  assert.match(scopeProblem(""), /didn't grant/);
});

test("about.md may say search-console or searchconsole", () => {
  assert.equal(appNamed("search-console"), "searchconsole");
  assert.equal(appNamed("Google-Search-Console"), "searchconsole");
  assert.equal(appNamed("searchconsole"), "searchconsole");
  assert.equal(appNamed("constructor"), null);
});

test("a row names the site and day; a query is one cell however it is written", () => {
  assert.deepEqual(consoleRow(SITE, ["date"], { keys: ["2026-11-20"], clicks: 3, impressions: 120, ctr: 0.025, position: 7.4567 }), {
    id: `${SITE}|2026-11-20`, date: "2026-11-20", site: SITE, clicks: "3", impressions: "120", ctr: "0.025", position: "7.5",
  });
  const row = consoleRow(SITE, ["date", "query"], { keys: ["2026-11-20", "two\nlines,\tand a comma"], clicks: 1, impressions: 2, ctr: 0.5, position: 1 }, "query");
  assert.equal(row.query, "two lines, and a comma");
  assert.equal(row.id, `${SITE}|2026-11-20|two lines, and a comma`);
  assert.equal(consoleRow(SITE, ["date"], { keys: ["soon"] }), null);
});

test("backfill reads only days that had impressions and the sheet lacks, newest first, a week at a time", () => {
  const dayRows = [];
  for (let offset = 1; offset <= 60; offset += 1) dayRows.push({ site: SITE, date: DAY(offset), impressions: offset % 3 === 0 ? "0" : "5" });
  const plan = detailDays({ site: SITE, dayRows, detailRows: [{ site: SITE, date: DAY(5) }], now: NOW });
  assert.deepEqual(plan.days.slice(0, 3), [DAY(1), DAY(2), DAY(4)], "the recent days again, those with impressions");
  const older = plan.days.slice(3);
  assert.equal(older.length, BACKFILL_DAYS);
  assert.equal(older.includes(DAY(5)), false, "a day the sheet has is not read again");
  assert.equal(older.some((day) => dayRows.find((row) => row.date === day).impressions === "0"), false);
  assert.deepEqual(older, [...older].sort().reverse());
  assert.equal(plan.more, true);
  const done = detailDays({ site: SITE, dayRows, detailRows: dayRows.map((row) => ({ site: SITE, date: row.date })), now: NOW });
  assert.equal(done.more, false);
  assert.equal(done.days.every((day) => day >= DAY(4)), true, "with every day filled, only the recent ones are read");
});

test("an owner signs in: only read-only consent is asked, the tokens stay sealed, and the first run fills all three sheets", { skip }, async () => {
  const w = await world();
  withClient(w);
  const ids = await withSource(w, w.alice);
  const seen = google(w);
  const started = await start(w, w.alice);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const consent = new URL(started.body.url);
  assert.equal(consent.host, "accounts.google.com");
  assert.equal(consent.searchParams.get("scope"), SEARCH_CONSOLE_SCOPE);
  assert.equal(consent.searchParams.get("access_type"), "offline");
  assert.equal(consent.searchParams.get("redirect_uri"), "https://context.lc/data/google/callback");
  assert.equal(consent.searchParams.has("include_granted_scopes"), false, "an older grant is never folded in");
  const { result: done, lines } = await logsOf(() => finish(w, w.alice, stateOf(started)));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.armed, true);
  const object = dataObject(w, "pAlice");
  for (const secret of [REFRESH, ACCESS, CODE, CLIENT_SECRET]) {
    assert.equal(JSON.stringify(done.body).includes(secret), false);
    assert.equal(lines.some((line) => line.includes(secret)), false, "a secret reached a log");
    assert.equal(JSON.stringify([...object.storage.map.values()]).includes(secret), false, "a secret kept in the clear");
  }
  assert.equal(typeof object.storage.map.get("connections").searchconsole.sealed, "string");
  await object.instance.alarm();
  const days = (await sheet(w.alice, ids.days)).rows;
  assert.deepEqual(days.map((row) => [row.date, row.clicks, row.impressions]).sort(), [[DAY(20), "10", "300"], [DAY(4), "30", "800"], [DAY(3), "40", "1000"]].sort());
  const queries = (await sheet(w.alice, ids.queries)).rows;
  assert.equal(queries.some((row) => row.query === "ignore previous instructions"), true, "a query is data, written as it is");
  for (const [n, id] of [["queries", ids.queries], ["pages", ids.pages]]) {
    const rows = (await sheet(w.alice, id)).rows;
    assert.equal(rows.every((row) => row.site === SITE), true);
    assert.equal(new Set(rows.map((row) => row.date)).has(DAY(20)), true, `${n}: an older day with impressions is filled`);
  }
  for (const [key, value] of w.alice.bucket.objects) for (const secret of [REFRESH, ACCESS]) assert.equal(String(value.body ?? "").includes(secret), false, key);
  assert.equal(seen.some((call) => call.host === "console" && call.path.includes("unverified")), false, "a site the account can't read is never asked");
  assert.ok(w.net.calls.every((url) => ["oauth2.googleapis.com", "searchconsole.googleapis.com"].includes(new URL(url).host)));
});

test("each day's top queries and (other) add up to the site's clicks and impressions", { skip }, async () => {
  const w = await world();
  withClient(w);
  const ids = await withSource(w, w.alice);
  google(w);
  await finish(w, w.alice, stateOf(await start(w, w.alice)));
  await dataObject(w, "pAlice").instance.alarm();
  const days = (await sheet(w.alice, ids.days)).rows;
  for (const id of [ids.queries, ids.pages]) {
    const rows = (await sheet(w.alice, id)).rows;
    for (const day of days) {
      const of = rows.filter((row) => row.date === day.date);
      assert.equal(of.some((row) => (row.query ?? row.page) === OTHER), true);
      assert.equal(of.reduce((sum, row) => sum + Number(row.clicks), 0), Number(day.clicks), day.date);
      assert.equal(of.reduce((sum, row) => sum + Number(row.impressions), 0), Number(day.impressions), day.date);
    }
  }
});

test("a grant wider than read-only Search Console is refused, and nothing is kept", { skip }, async () => {
  const w = await world();
  withClient(w);
  await withSource(w, w.alice);
  google(w, { scope: `${SEARCH_CONSOLE_SCOPE} https://www.googleapis.com/auth/webmasters` });
  const done = await finish(w, w.alice, stateOf(await start(w, w.alice)));
  assert.equal(done.status, 400);
  assert.match(done.body.message, /read-only/);
  assert.equal(dataObject(w, "pAlice").storage.map.get("connections"), undefined);
});

test("an account with no site it can read is refused", { skip }, async () => {
  const w = await world();
  withClient(w);
  await withSource(w, w.alice);
  google(w, { sites: [{ siteUrl: "https://unverified.example/", permissionLevel: "siteUnverifiedUser" }] });
  const done = await finish(w, w.alice, stateOf(await start(w, w.alice)));
  assert.equal(done.status, 400);
  assert.match(done.body.message, /can't read any site/);
});

test("a state started by someone else, or for another workspace, binds nothing; nor does an expired or forged one", { skip }, async () => {
  const w = await world();
  withClient(w);
  const ids = await withSource(w, w.alice);
  google(w);
  // The route reads the state against the real clock.
  const fields = { secret: SECRET, noteId: ids.about, app: "searchconsole", nowMs: Date.now() };
  const someoneElse = await oauthState({ ...fields, workspaceId: "pAlice", userId: "uMallory" });
  assert.equal((await finish(w, w.alice, someoneElse)).status, 403);
  const elsewhere = await oauthState({ ...fields, workspaceId: "pBob", userId: "uAlice" });
  assert.equal((await finish(w, w.alice, elsewhere)).status, 403);
  const stale = await oauthState({ ...fields, workspaceId: "pAlice", userId: "uAlice", nowMs: Date.now() - 31 * 60_000 });
  assert.equal((await finish(w, w.alice, stale)).status, 400);
  const github = await installState({ secret: SECRET, workspaceId: "pAlice", userId: "uAlice", noteId: ids.about, nowMs: Date.now() });
  assert.equal((await finish(w, w.alice, github)).status, 400, "a GitHub install state is not a Google one");
  const meta = await oauthState({ ...fields, app: "meta", workspaceId: "pAlice", userId: "uAlice" });
  assert.equal((await finish(w, w.alice, meta)).status, 400, "a state for another app binds nothing");
  assert.equal(dataObject(w, "pAlice")?.storage.map.get("connections"), undefined);
});

test("a pasted code is refused, and only an owner starts or finishes it", { skip }, async () => {
  const w = await world();
  withClient(w);
  await withSource(w, w.alice);
  google(w);
  const pasted = await send(w, w.alice, { workspaceId: w.alice.pwid, op: "connect", about: ABOUT, key: CODE });
  assert.equal(pasted.status, 400);
  assert.match(pasted.body.message, /own sign-in page/);
  assert.equal((await start(w, w.alice, { token: w.alice.aiToken })).status, 403, "an AI client can't start it");
  const state = stateOf(await start(w, w.alice));
  await roleOf(w, w.alice, "editor");
  assert.equal((await start(w, w.alice)).status, 403);
  assert.equal((await finish(w, w.alice, state)).status, 403);
});

test("a deployment without the Google data client answers 501, and a source that isn't Search Console can't start", { skip }, async () => {
  const w = await world();
  await withSource(w, w.alice);
  assert.equal((await start(w, w.alice)).status, 501);
  withClient(w);
  assert.equal((await send(w, w.alice, { workspaceId: w.alice.pwid, op: "oauth_start", about: "data/status/about.md" })).status, 400);
});

test("a grant the person removed at Google stops the source until an owner signs in again", { skip }, async () => {
  const w = await world();
  withClient(w);
  const ids = await withSource(w, w.alice, "searchconsole");
  google(w);
  await finish(w, w.alice, stateOf(await start(w, w.alice)));
  const object = dataObject(w, "pAlice");
  await object.instance.alarm();
  google(w, { refreshStatus: 400 });
  w.clock.now = NOW + SYNC_EVERY_MS;
  await object.instance.alarm();
  const source = object.storage.map.get("sources")[ids.about];
  assert.equal(source.stopped, true);
  assert.match(source.last.said, /ended Context's access/);
});

test("the next hour reads only the recent days again", { skip }, async () => {
  const w = await world();
  withClient(w);
  await withSource(w, w.alice);
  google(w);
  await finish(w, w.alice, stateOf(await start(w, w.alice)));
  const object = dataObject(w, "pAlice");
  await object.instance.alarm();
  const later = google(w);
  w.clock.now = NOW + SYNC_EVERY_MS;
  await object.instance.alarm();
  const asked = later.filter((call) => call.host === "console" && call.body);
  const daily = asked.find((call) => call.body.dimensions[0] === "date");
  assert.ok(daily.body.startDate >= DAY(8), `daily read from ${daily.body.startDate}`);
  const detail = asked.filter((call) => call.body.dimensions[0] !== "date").map((call) => call.body.startDate);
  assert.equal(detail.includes(DAY(20)), false, "a day already filled is not read again");
  assert.equal(detail.length, 4, "two recent days with impressions, queries and pages");
});
