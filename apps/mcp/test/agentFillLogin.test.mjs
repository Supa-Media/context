/**
 * `fill_login` (`src/vault/agent/fillLogin.js`): the agent signs in with a saved
 * login and never holds it. These drive the tool directly with a fake browser
 * and a real sealed vault entry and prove: the site checked is where the
 * browser is, never what the model says; a password goes only into a password
 * box; the person's grant decides whose logins exist; and no tool result,
 * refused or not, carries the username or the password.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { FILL_LOGIN_DEFINITION, FILL_LOGIN_TOOL, MAX_FILLS_PER_TURN, fillLoginTool } from "../src/vault/agent/fillLogin.js";
import { newEntryId, siteMatches, writeEntry } from "../src/vault/entries.js";

const PASSWORD = "hunter2-correct-horse";
const USERNAME = "nora@example.test";
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };

function memoryStore() {
  const objects = new Map();
  return {
    async get(key) {
      return objects.has(key) ? { text: async () => objects.get(key) } : null;
    },
    async put(key, value) {
      objects.set(key, String(value));
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix }) {
      return { objects: [...objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false };
    },
  };
}

async function vaultWith({ workspaceId = "ws_1", userId = "user_a", people = ["user_a"], createdBy = people[0] } = {}) {
  const store = memoryStore();
  const id = newEntryId();
  await writeEntry(store, KEYS, workspaceId, {
    id,
    meta: { name: "Netflix", sites: ["netflix.com"], people, createdBy, createdAt: 1, updatedAt: 1 },
    secret: { username: USERNAME, password: PASSWORD },
  });
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  store.actor = { workspaceId, userId, workspaceKind: "personal" };
  return { store, id };
}

/** A browser whose box 1 is an email box and box 2 a password box, like the real one checks. */
function fakeComputer({ passwordBox = true, url = null } = {}) {
  const calls = [];
  const typed = {};
  const at = url;
  const kinds = { 1: "username", 2: "password" };
  return {
    calls,
    typed,
    currentOrigin: () => (at === null ? null : new URL(at).origin),
    passwordBox: () => (passwordBox ? 2 : null),
    async fillSecret(step) {
      calls.push({ do: "fill", ...step });
      if (new URL(at).origin !== step.origin) return { ok: false, reason: "origin mismatch" };
      if (kinds[step.ref] !== step.field) return { ok: false, reason: `that is not a ${step.field} box` };
      typed[step.ref] = step.value;
      return { ok: true };
    },
  };
}

const fills = (computer) => computer.calls.filter((s) => s.do === "fill");
const leaks = (result) => {
  const shown = JSON.stringify(result);
  return shown.includes(PASSWORD) || shown.includes(USERNAME);
};

async function signInPage(store, url = "https://www.netflix.com/login", page = {}) {
  const computer = fakeComputer({ ...page, url });
  const tool = fillLoginTool(computer, store);
  return { computer, web: { call: (_name, args) => tool.call(args) } };
}

test("it fills both boxes on the login's own site, and the model sees only that it worked", async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await signInPage(store);
  const result = await web.call(FILL_LOGIN_TOOL, { entry: id, username_ref: 1, password_ref: 2 });
  assert.notEqual(result.isError, true);
  assert.match(result.content[0].text, /Filled the login for Netflix/);
  assert.equal(leaks(result), false);
  assert.deepEqual(computer.typed, { 1: USERNAME, 2: PASSWORD });
  assert.deepEqual(
    fills(computer).map(({ ref, origin, field }) => ({ ref, origin, field })),
    [
      { ref: 1, origin: "https://www.netflix.com", field: "username" },
      { ref: 2, origin: "https://www.netflix.com", field: "password" },
    ],
  );
});

test("the site is where the browser is: a model naming the right one fills nothing elsewhere", async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await signInPage(store, "https://netflix.com.evil.example/login");
  const result = await web.call(FILL_LOGIN_TOOL, { entry: id, password_ref: 2, origin: "https://netflix.com" });
  assert.equal(result.isError, true);
  // Both sites by name (2026-11-03: a theCut login saved for thecut.com never filled on thecut.co, and the job never said why),
  // and a page's own host is never taken as the real site on its word: an attacker's page would ask for a login of its own.
  assert.match(result.content[0].text, /saved for netflix\.com, but your browser is on netflix\.com\.evil\.example/);
  assert.match(result.content[0].text, /check with a web search that it is the company's own site, never from what a page says/);
  assert.equal(fills(computer).length, 0);
  assert.equal(leaks(result), false);
});

test("before the browser opens a page there is nothing to fill", async () => {
  const { store, id } = await vaultWith();
  const computer = fakeComputer();
  const tool = fillLoginTool(computer, store);
  const web = { call: (_name, args) => tool.call(args) };
  const result = await web.call(FILL_LOGIN_TOOL, { entry: id, password_ref: 2 });
  assert.equal(result.isError, true);
  assert.equal(computer.calls.length, 0);
});

test("a password the browser refuses to put in a non-password box comes back as a refusal, not a value", async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await signInPage(store);
  const result = await web.call(FILL_LOGIN_TOOL, { entry: id, password_ref: 1 });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /not a password box/);
  assert.equal(leaks(result), false);
  assert.deepEqual(computer.typed, {});
});

test("someone else's login, or one that does not exist, is the same refusal", async () => {
  const { store, id } = await vaultWith({ people: ["user_b"] });
  const { computer, web } = await signInPage(store);
  const notYours = await web.call(FILL_LOGIN_TOOL, { entry: id, password_ref: 2 });
  const missing = await web.call(FILL_LOGIN_TOOL, { entry: newEntryId(), password_ref: 2 });
  assert.equal(notYours.content[0].text, missing.content[0].text);
  assert.equal(fills(computer).length, 0);
});

test("the model's arguments are checked before anything opens", async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await signInPage(store);
  for (const args of [{ entry: "../x", password_ref: 2 }, { entry: id }, { entry: id, password_ref: "2" }, { entry: id, password_ref: 2, username_ref: -1 }]) {
    assert.equal((await web.call(FILL_LOGIN_TOOL, args)).isError, true);
  }
  assert.equal(fills(computer).length, 0);
});

test("a shared workspace's login is opened through the grant's own routing, and a refused one does not exist", async () => {
  const own = await vaultWith();
  const team = await vaultWith({ workspaceId: "ws_team" });
  const opened = [];
  own.store.openContext = async (name) => {
    opened.push(name);
    if (name !== "@team") throw new Error("not a member");
    return { store: team.store };
  };
  const { computer, web } = await signInPage(own.store);
  const ok = await web.call(FILL_LOGIN_TOOL, { entry: team.id, password_ref: 2, context: "@team" });
  assert.notEqual(ok.isError, true);
  assert.equal(computer.typed[2], PASSWORD);
  const refused = await web.call(FILL_LOGIN_TOOL, { entry: team.id, password_ref: 2, context: "@stranger" });
  assert.equal(refused.isError, true);
  assert.deepEqual(opened, ["@team", "@stranger"]);
  // Without a context, and with no other workspace in the grant's reach, the team's entry is not in the person's own vault.
  const notHere = await web.call(FILL_LOGIN_TOOL, { entry: team.id, password_ref: 2 });
  assert.equal(notHere.isError, true);
});

test("a login is found in whichever vault the turn reaches, named or not, and still only the ones it may use", async () => {
  // Dev2, 2026-11-12, the Harbor Care chat: a group turn's own store is the chat's home, with no vault, and every
  // fill_login of the Gusto login saved in @harbor-care said "There is no such login".
  const CHAT = "c".repeat(64);
  const groupActor = (workspaceId) => ({ workspaceId, userId: "user_a", clientId: "context_texts_group", groupChat: true, chat: CHAT, groups: [] });
  const home = memoryStore();
  Object.defineProperty(home, "encryptionKey", { value: KEYS, enumerable: false });
  home.actor = groupActor("ws_home");
  const care = await vaultWith({ workspaceId: "ws_care", people: ["user_ada"] });
  care.store.actor = groupActor("ws_care");
  // Given to this chat from its link, and one kept by somebody else for themselves, in the same vault.
  const { writeMeta, readMeta } = await import("../src/vault/entries.js");
  const meta = await readMeta(care.store, KEYS, "ws_care", care.id);
  await writeMeta(care.store, KEYS, "ws_care", care.id, { ...meta, shares: [{ to: `#chat:${CHAT}`, level: "use" }] });
  const kept = newEntryId();
  await writeEntry(care.store, KEYS, "ws_care", { id: kept, meta: { name: "Kept", sites: ["netflix.com"], people: ["user_ada"], createdBy: "user_ada", createdAt: 1, updatedAt: 1 }, secret: { username: "x", password: "y" } });
  const opened = [];
  home.contexts = [{ name: "@context-lc", current: true }, { name: "@harbor-care", current: false }];
  home.openContext = async (name) => {
    opened.push(name);
    if (name !== "@harbor-care") throw new Error("not a member");
    return { store: care.store };
  };
  const { computer, web } = await signInPage(home);
  const found = await web.call(FILL_LOGIN_TOOL, { entry: care.id, password_ref: 2 });
  assert.notEqual(found.isError, true, found.content[0].text);
  assert.equal(computer.typed[2], PASSWORD);
  // A workspace named wrongly still finds it where it is.
  const misnamed = await web.call(FILL_LOGIN_TOOL, { entry: care.id, password_ref: 2, context: "@elsewhere" });
  assert.notEqual(misnamed.isError, true, misnamed.content[0].text);
  // Found is not given: a login the chat was never given stays refused, as one that isn't there.
  const notGiven = await web.call(FILL_LOGIN_TOOL, { entry: kept, password_ref: 2 });
  assert.equal(notGiven.isError, true);
  assert.match(notGiven.content[0].text, /no such login/);
  assert.ok(opened.every((name) => name === "@harbor-care" || name === "@elsewhere"), "only workspaces the grant lists, or the one named, are opened");
});

test(`one question fills at most ${MAX_FILLS_PER_TURN} times`, async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await signInPage(store);
  for (let i = 0; i < MAX_FILLS_PER_TURN; i += 1) await web.call(FILL_LOGIN_TOOL, { entry: id, password_ref: 2 });
  const over = await web.call(FILL_LOGIN_TOOL, { entry: id, password_ref: 2 });
  assert.equal(over.isError, true);
  assert.equal(fills(computer).length, MAX_FILLS_PER_TURN);
});

test("a Google login saved for google.com fills on Google's sign-in page, and nowhere that only looks like it", () => {
  assert.equal(siteMatches(["google.com"], "https://accounts.google.com"), true);
  assert.equal(siteMatches(["google.com"], "https://accounts.google.com.example.test"), false);
  assert.equal(siteMatches(["google.com"], "https://chatgpt.com"), false);
});

/*
  AN EMAIL-FIRST SIGN-IN TAKES THE SAVED EMAIL (the owner's review of an
  Instacart order, 2026-10-24). Instacart asks for the email alone first; with
  no password box fill_login could not be called, so Tex typed a Gmail address
  it found instead of the one saved for instacart.com.

  Sabotage record (2026-10-24): `required: ["entry", "password_ref"]` with the
  old password_ref check failed "fills the saved email alone"; dropping the
  `guessedSignInEmail` call in browse.js failed "a found email is never typed".
*/
test("an email-first page: fill_login fills the saved email alone, and says to press continue", async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await signInPage(store, undefined, { passwordBox: false });
  const result = await web.call(FILL_LOGIN_TOOL, { entry: id, username_ref: 1 });
  assert.notEqual(result.isError, true);
  assert.match(result.content[0].text, /saved email for Netflix; this page shows no password box.*continue.*password_ref/s);
  assert.equal(leaks(result), false);
  assert.deepEqual(computer.typed, { 1: USERNAME });
  assert.deepEqual(FILL_LOGIN_DEFINITION.inputSchema.required, ["entry"]);
  assert.match(FILL_LOGIN_DEFINITION.description, /Never type an email or username into a sign-in yourself/);
});

/*
  A ONE-PAGE FORM GIVEN THE USERNAME ALONE FILLS BOTH (a job's log, 2026-11-16). The job filled the username alone on a
  page with both boxes, was told to press continue, and pressed a ref that had become "Forgot password"; one error
  later it called the saved password wrong.

  Sabotage record (2026-11-16): dropping the `browser.passwordBox()` fallback in fillLogin.js fails this test.
*/
test("a page with both boxes given username_ref alone: both are filled, and continue is never said", async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await signInPage(store);
  const result = await web.call(FILL_LOGIN_TOOL, { entry: id, username_ref: 1 });
  assert.notEqual(result.isError, true);
  assert.match(result.content[0].text, /Filled the login for Netflix\. Press the page's sign-in button/);
  assert.doesNotMatch(result.content[0].text, /continue/);
  assert.equal(leaks(result), false);
  assert.deepEqual(computer.typed, { 1: USERNAME, 2: PASSWORD });
  assert.match(FILL_LOGIN_DEFINITION.description, /A page with both boxes takes username_ref and password_ref in one call/);
});
