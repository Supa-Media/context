/**
 * `tex_desk` (`src/tools/texDesk.js`): the keys of the notes Tex's desk reads are looked up and kept by Context
 * through the Tex service's door (`callTexAction`), never by Tex calling the store. These call that door as a 1:1
 * turn's call does, with the arguments Tex's desk sends, and prove: only the
 * person's own private connection to their personal workspace touches anything; only Tex's own notes are looked up,
 * and only the chat's two history files are made; a key is kept only when it is a note of the session's own
 * workspace's object, whatever an argument says; and a model's call never reaches the action.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 * 1. `learn` skipping `deskEligible`: "a session that is not the owner's private 1:1 touches nothing" fails.
 * 2. `own` checking `person:` with any workspace: "a key of another workspace's object is never kept" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";

/** The keys file beside the record, as Context keeps it (`texDesk.js` `DESK_KEYS`). */
const DESK_KEYS = ".context/agent/history/desk.json";
/** The notes Tex's desk names to learn, and the one older name it still looks up (the value Tex's desk sends). */
const PATHS = { about: "tex/about.md", jobs: "tex/jobs.md", voice: "tex/voice.md", calendar: "tex/calendar.md", card: "tex/group-card.md" };
const OLD_PATHS = { about: "tex/about-me.md" };

const ABOUT = "01900000-0000-7000-8000-00000000a001";
const JOBS = "01900000-0000-7000-8000-00000000a002";
const OWN = { current: true, kind: "personal", role: "owner", tier: "private" };
const session = (workspaceId = "ws_1") => ({ scope: "private", scopes: ["context:read", "context:write", "context:private"], workspaceId, actorClientId: "context_texts", role: "owner" });

/** A store whose lookup answers `keys` and records every lookup and write. */
function deskStore({ contexts = [OWN], keys = {}, held = {} } = {}) {
  const asked = [];
  const written = [];
  return {
    asked,
    written,
    store: {
      contexts,
      keysAt: async (paths) => (asked.push(paths), Object.fromEntries(paths.map((path) => [path, keys[path] ?? false]))),
      get: async (key) => (key in held ? { etag: "e", text: async () => held[key] } : null),
      put: async (key, body, options) => (written.push({ key, body, onlyIf: options?.onlyIf ?? null }), {}),
    },
  };
}

const learn = (store, args, who = session()) => callTexAction({ name: "tex_desk", arguments: args }, store, who);
/** The desk's one lookup, as Tex's desk makes it on each kept exchange. */
const learnDeskKeys = (store, who = session()) => learn(store, { op: "learn", paths: PATHS, old: OLD_PATHS }, who);

test("a 1:1 turn's lookup keeps the desk's own keys and makes the chat's two history files once", async () => {
  const { store, asked, written } = deskStore({ keys: { "tex/about.md": `tex/person:ws_1/notes/${ABOUT}.md`, "tex/jobs.md": `tex/person:ws_1/notes/${JOBS}.md` } });
  await learnDeskKeys(store);
  assert.equal(asked.length, 1, "one lookup");
  assert.ok(asked[0].includes("tex/history.ledger.json") && asked[0].includes("tex/conversations.ledger.json"));
  const files = written.filter((entry) => entry.key.startsWith("tex/"));
  assert.deepEqual(files.map((entry) => entry.key), ["tex/history.ledger.json", "tex/conversations.ledger.json"]);
  assert.ok(files.every((entry) => entry.onlyIf?.absent === true), "made only where none is");
  const kept = written.filter((entry) => entry.key === DESK_KEYS);
  assert.equal(kept.length, 1);
  assert.deepEqual(JSON.parse(kept[0].body).direct, { about: `notes/${ABOUT}.md`, jobs: `notes/${JOBS}.md`, voice: false, calendar: false, card: false });
});

test("keys that did not change are not written again", async () => {
  const direct = { about: `notes/${ABOUT}.md`, jobs: false, voice: false, calendar: false, card: false };
  const { store, written } = deskStore({ keys: { "tex/about.md": `tex/person:ws_1/notes/${ABOUT}.md`, "tex/history.ledger.json": "k", "tex/conversations.ledger.json": "k" }, held: { [DESK_KEYS]: JSON.stringify({ v: 1, direct }) } });
  const result = await learnDeskKeys(store);
  assert.deepEqual(result.structuredContent, { learned: true, changed: false });
  assert.deepEqual(written, []);
});

test("a key of another workspace's object is never kept, whatever the session is asked to name", async () => {
  const { store, written } = deskStore({ keys: { "tex/about.md": `tex/person:ws_other/notes/${ABOUT}.md`, "tex/jobs.md": `tex/person:ws_1/notes/${JOBS}.md` } });
  const result = await learn(store, { op: "learn", paths: { about: "tex/about.md", jobs: "tex/jobs.md" }, old: {} });
  assert.equal(result.structuredContent.changed, true);
  assert.deepEqual(JSON.parse(written.find((entry) => entry.key === DESK_KEYS).body).direct, { jobs: `notes/${JOBS}.md` });
  assert.equal((await learn(store, { op: "learn", paths: { about: "tex/about.md" }, old: {}, workspaceId: "ws_other" })).isError, true, "no argument names a workspace");
});

test("a session that is not the owner's private 1:1 touches nothing", async () => {
  for (const current of [{ ...OWN, kind: "shared" }, { ...OWN, role: "editor" }, { ...OWN, tier: "team" }]) {
    const { store, asked, written } = deskStore({ contexts: [current] });
    const result = await learn(store, { op: "learn", paths: { about: "tex/about.md" }, old: {} });
    assert.deepEqual(result.structuredContent, { learned: false, changed: false }, JSON.stringify(current));
    assert.deepEqual([asked, written], [[], []]);
  }
  const { store, asked, written } = deskStore();
  await learnDeskKeys(store, { ...session(), workspaceId: "" });
  assert.deepEqual([asked, written], [[], []], "no workspace on the session: nothing");
});

test("only Tex's own notes are looked up: anything else is refused before the store is touched", async () => {
  const refused = [
    {},
    { op: "keep" },
    { op: "learn" },
    { op: "learn", paths: { about: "notes/secret.md" } },
    { op: "learn", paths: { about: "tex/../private/diary.md" } },
    { op: "learn", paths: { about: ".context/agent/history/texts.json" } },
    { op: "learn", paths: { about: "tex/about.txt" } },
    { op: "learn", paths: { about: "@band/tex/about.md" } },
    { op: "learn", paths: { About: "tex/about.md" } },
    { op: "learn", paths: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`n${"abcdefghi"[i]}`, `tex/n${i}.md`])) },
    { op: "learn", paths: { about: "tex/about.md" }, old: { jobs: "tex/jobs-old.md" } },
    { op: "learn", paths: { about: "tex/about.md" }, keys: { "tex/about.md": "x" } },
  ];
  for (const args of refused) {
    const { store, asked, written } = deskStore();
    const result = await learn(store, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.deepEqual([asked, written], [[], []], JSON.stringify(args));
  }
});

test("a model's tool call never reaches the action", async () => {
  const { store, asked, written } = deskStore();
  const result = await callToolForSession({ name: "tex_desk", arguments: { op: "learn", paths: { about: "tex/about.md" }, old: {} } }, store, session());
  assert.equal(result.isError, true);
  assert.deepEqual([asked, written], [[], []]);
});

test("the desk read takes no argument and a model's call never reaches it", async () => {
  let reads = 0;
  const store = { texDesk: async () => (reads++, {}), get: async () => null, put: async () => ({}), list: async () => ({ objects: [] }) };
  for (const args of [{ op: "read", workspaceId: "ws_other" }, { op: "read", owner: "person:ws_other" }]) {
    assert.equal((await learn(store, args)).isError, true, JSON.stringify(args));
  }
  assert.equal((await callToolForSession({ name: "tex_desk", arguments: { op: "read" } }, store, session())).isError, true);
  assert.equal(reads, 0);
});

test("the desk carries the 1:1's open promises by key, as it carries About me", async () => {
  const { readDesk, DESK_KEYS_KEY } = await import("../src/texStore/desk.js");
  const KEY = "notes/0195f3a0-0000-7000-8000-000000000001.md";
  const bodies = new Map([[DESK_KEYS_KEY, JSON.stringify({ v: 1, direct: { promises: KEY, jobs: false } })], [KEY, "# Open promises\n\n(nothing open)\n"]]);
  const objects = { get: (key) => (bodies.has(key) ? { etag: "e1", body: new TextEncoder().encode(bodies.get(key)) } : null) };
  const { notes } = readDesk(objects);
  assert.equal(notes.promises.text, "# Open promises\n\n(nothing open)\n");
  assert.equal(notes.jobs, false);
});
