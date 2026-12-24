// What a reader can learn from a grep the trigram index answers (src/workspaceStore/grepIndex.js, reached through
// `ws.grep` and src/workspaceStore/grepHere.js), written as an attacker: whether a note they may not see can be read,
// counted or guessed at. The grep that reads every note (`grepIndexServes` false) is the reference throughout.
//
// Two kinds of check:
//   - the same workspace, asked both ways: the same lines, and every cursor a note this reader may see;
//   - two workspaces that differ only in notes this reader may not see (`twins`): every field of every answer is the
//     same, so nothing in one, `read`, `encrypted` and `cursor` included, depends on what is hidden.
//
// Sabotage record (on a scratch copy of the sources, 2026-12-24), each in `grepIndexSearch.js`:
//   `wants` answers true without `judge.sees`             → "each reader is answered from the index" and nine more fail.
//   a note not wanted still moves `last` on               → "each reader ...", "a cursor made up" and three more fail.
//   the page ends at a note before it is judged           → "a hidden match after the last one shown" fails.
//   a changed note no longer wanted is not dropped        → "a note hidden while a grep waits its turn" fails.
//   the rules stamp not compared                          → "a note hidden, opened, moved" and two more fail.
//   the private tables asked for every reader             → the three tests of the work done fail.
//   the notes of a folder listed, hidden ones counted, to
//   find out if it is small (as first written)            → "what a small folder answers" and "spelled out" fail.
import { test } from "node:test";
import assert from "node:assert/strict";

import { TEX_TABLES, texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { judgeFor, parsedRules, serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient, HOMES } from "../src/workspaceStore/api.js";
import { grepHere } from "../src/workspaceStore/grepHere.js";
import { toolGrepNotes } from "../src/tools/grepNotes.js";
import { FRESH_NOTES, workspaceGrepIndex } from "../src/workspaceStore/grepIndex.js";
import { READS_AS_CHAT, READS_AS_GUEST, SEALED } from "../src/privacy/engine.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

/** SQLite as a Durable Object gives it, with every statement and the bytes it answered kept (`work`). */
function meteredSql() {
  const db = new DatabaseSync(":memory:");
  const work = { statements: [], bytes: 0 };
  const sizeOf = (value) => (typeof value === "string" ? value.length : value?.byteLength ?? 8);
  return {
    work,
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const rows = statement.all(...binds);
        work.statements.push(query);
        for (const row of rows) for (const value of Object.values(row)) work.bytes += sizeOf(value);
        return { toArray: () => rows };
      }
      work.statements.push(query);
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const NOTE_TOKEN = "@#share-note-0001";
const FOLDER_TOKEN = "@#share-folder-01";
const SEALED_ROOM = "@#sealed-room-001";
const LOCKED = "---\ncontext_encryption: v1\n---\nneedle under lock\n";

/** Team folders with private folders in them, private folders with team notes in them, a group, and one named grant each. */
const MEMBER_RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [
    { prefix: "projects", visibility: "team" },
    { prefix: "projects/secret", visibility: "private" },
    { prefix: "projects/leads", visibility: "@leads" },
    { prefix: "areas", visibility: "private" },
    { prefix: "areas/lent", visibility: FOLDER_TOKEN },
    { prefix: "archive", visibility: "team" },
    { prefix: "archive/secret", visibility: "private" },
    { prefix: "rooms", visibility: SEALED },
    { prefix: "rooms/one", visibility: SEALED_ROOM },
  ],
  notes: [
    { path: "areas/open.md", visibility: "team" },
    { path: "areas/lent-one.md", visibility: NOTE_TOKEN },
    { path: "projects/a/held.md", visibility: "private" },
    { path: "projects/a/leads-only.md", visibility: "@leads" },
  ],
};
/** The same workspace as somebody outside it is judged: `team` never appears. */
const GUEST_RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [{ prefix: "areas/lent", visibility: FOLDER_TOKEN }],
  notes: [{ path: "areas/lent-one.md", visibility: NOTE_TOKEN }],
};

const READERS = {
  owner: { scope: "private", groups: ["@ada"] },
  member: { scope: "team", groups: [] },
  // What a signed-in member really holds: their own handle, whatever has been shared with them.
  memberWithHandle: { scope: "team", groups: ["@kemi"] },
  lentNote: { scope: "team", groups: ["@kemi", NOTE_TOKEN] },
  lentFolder: { scope: "team", groups: ["@kemi", FOLDER_TOKEN] },
  lead: { scope: "team", groups: ["@kemi", "@leads"] },
  roomPerson: { scope: "team", groups: ["@kemi", SEALED_ROOM] },
  outsider: { scope: "team", groups: [READS_AS_GUEST, NOTE_TOKEN], audience: "guest" },
  outsiderWithNothing: { scope: "team", groups: [READS_AS_GUEST], audience: "guest" },
  chat: { scope: "team", groups: [READS_AS_CHAT], audience: "chat", chatNames: [READS_AS_CHAT, FOLDER_TOKEN] },
};

async function workspace(notes = [], { rules = MEMBER_RULES, guest = GUEST_RULES } = {}) {
  const sql = meteredSql();
  const objects = texObjects(sql);
  const texNotes = texObjects(sql, { tables: TEX_TABLES });
  const rows = workspaceRows(sql);
  const store = {
    sql, rows, objects,
    members: workspaceMembers(sql),
    facts: workspaceFacts(sql, objects),
    grepIndex: workspaceGrepIndex(sql, { rows }),
    grepIndexServes: true,
    grepConcurrencyEnabled: false,
  };
  const object = { fetch: (request) => serveWorkspaceStore(store, request) };
  const client = workspaceClient({ WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => object } }, "ws_one");
  let at = 10;
  let made = 0;
  const numbers = new Map(); // path: its row's number
  const ws = {
    store, client, sql,
    /** Every live note's path, read from the rows and not from either grep. */
    paths: () => rows.filesUnder("").map((row) => row.path),
    numbers,
    async write(path, text, { tex = false } = {}) {
      const known = numbers.has(path);
      const n = known ? numbers.get(path) : (made += 1);
      if (tex) await texNotes.put(`notes/${ID(n)}.md`, text, {});
      else await client.bodies.put(`notes/${ID(n)}.md`, text);
      if (known) return;
      numbers.set(path, n);
      const storageKey = tex ? { storageKey: `tex/person:ws_one/notes/${ID(n)}.md` } : {};
      await client.rows.put([{ id: `n${n}`, noteId: ID(n), path, kind: "file", uploaded: 1, at: (at += 1), ...storageKey }]);
    },
    async move(path, to) {
      const n = numbers.get(path);
      const { storageKey } = rows.get([`n${n}`])[0];
      numbers.delete(path);
      numbers.set(to, n);
      await client.rows.put([{ id: `n${n}`, noteId: ID(n), path: to, kind: "file", uploaded: 1, at: (at += 1), ...(storageKey ? { storageKey } : {}) }]);
    },
    async remove(path) {
      await client.rows.remove([`n${numbers.get(path)}`], (at += 1));
      numbers.delete(path);
    },
    async erase(path) {
      await client.bodies.delete(`notes/${ID(numbers.get(path))}.md`);
    },
    rules: (next, audience = "member") => client.rules.put(next, audience),
    /** The index brought some of the way, or all of it. */
    step: (most) => store.grepIndex.catchUp({ rows: most }),
    settle() {
      for (let turn = 0; turn < 1_000; turn += 1) if (store.grepIndex.catchUp({ rows: 200, bytes: 1 << 22 }) === 0) return;
      assert.fail("the index never caught up");
    },
    async grep(reader, ask, { indexed = true } = {}) {
      store.grepIndexServes = indexed;
      const answer = await client.grep({ ...reader, ...ask });
      store.grepIndexServes = true;
      return answer;
    },
  };
  if (rules !== null) await ws.rules(rules);
  if (guest !== null) await ws.rules(guest, "guest");
  for (const [path, text, options] of notes) await ws.write(path, text, options);
  await client.setHome(HOMES.OBJECT);
  return ws;
}

const linesOf = (answer) => answer.notes.flatMap((note) => note.found.map(({ line, text }) => `${note.path}:${line}: ${text}`));
const visibleTo = (ws, reader) => {
  const judge = judgeFor(ws.store.rows, reader);
  return new Set(ws.paths().filter((path) => judge.sees({ path })));
};
const inOrder = (paths) => paths.every((path, n) => n === 0 || paths[n - 1] <= path);

/** Every page of one grep; `between(n)` runs after page n. */
async function pages(ws, reader, ask, { indexed = true, between = null } = {}) {
  const out = [];
  let cursor = ask.cursor;
  do {
    const answer = await ws.grep(reader, { ...ask, cursor }, { indexed });
    assert.equal(answer.served, true);
    assert.equal(answer.error, undefined, JSON.stringify(ask));
    out.push(answer);
    if (answer.cursor !== null) assert.ok(cursor === undefined || answer.cursor > cursor, `a cursor that did not move on: ${answer.cursor}`);
    cursor = answer.cursor;
    if (between !== null && cursor !== null) await between(out.length);
    assert.ok(out.length < 500, "a grep that never ends");
  } while (cursor !== null);
  return out;
}

/** One ask answered both ways, page by page: the same lines, none from a hidden note, and no hidden note's path. */
async function sameBothWays(ws, reader, ask, label = "") {
  const what = `${label} ${JSON.stringify({ reader, ask })}`;
  const visible = visibleTo(ws, reader);
  const reference = (await pages(ws, reader, { ...ask, limit: 500 }, { indexed: false })).flatMap((page) => page.notes);
  const got = await pages(ws, reader, ask);
  let from = ask.cursor ?? "";
  for (const page of got) {
    for (const { path } of page.notes) assert.ok(visible.has(path), `quoted a hidden note, ${path}: ${what}`);
    assert.ok(inOrder(page.notes.map((note) => note.path)), `not in path order: ${what}`);
    if (page.cursor !== null) assert.ok(visible.has(page.cursor), `the cursor names a note this reader may not see, ${page.cursor}: ${what}`);
    const due = reference.filter(({ path }) => path > from && (page.cursor === null || path <= page.cursor));
    assert.deepEqual(linesOf(page), linesOf({ notes: due }), `not every match up to the cursor, or one past it: ${what}`);
    if (page.indexed === true) assert.equal(page.total, null, "the index counts nothing it did not read");
    from = page.cursor ?? from;
  }
  assert.deepEqual(got.flatMap(linesOf), linesOf({ notes: reference }), what);
  return got;
}

const NOTES = [
  ["projects/plan.md", "# Plan\nneedle in the open\n"],
  ["projects/a/one.md", "needle one\n"],
  ["projects/a/held.md", "needle held back by name\n"],
  ["projects/a/leads-only.md", "needle for leads\n"],
  ["projects/secret/hidden.md", "needle hidden\n"],
  ["projects/secret/locked.md", LOCKED],
  ["projects/leads/pay.md", "needle pay\n"],
  ["projects/locked.md", LOCKED],
  ["areas/health.md", "needle health\n"],
  ["areas/open.md", "needle opened by name\n"],
  ["areas/lent-one.md", "needle lent\n"],
  ["areas/lent/x.md", "needle lent folder\n"],
  ["areas/marked.md", "nee<!--c:ab12-->dle in a hidden comment<!--/c:ab12-->\n"],
  ["projects/marked.md", "nee<!--c:ab12-->dle in a comment<!--/c:ab12-->\n"],
  ["archive/old.md", "needle old\n"],
  ["archive/secret/old.md", "needle old hidden\n"],
  ["rooms/one/memory.md", "needle room one\n"],
  ["rooms/two/memory.md", "needle room two\n"],
  ["tex/me.md", "needle to tex\n", { tex: true }],
  ["zz-last-private.md", "needle last\n"],
];
/** Enough open notes beside `NOTES` that no folder is small enough to be read whole without asking the index. */
const PADDING = Array.from({ length: 30 }, (_, n) => [`projects/pad/${String(n).padStart(2, "0")}.md`, n % 5 === 0 ? `needle pad ${n}\n` : `hay ${n}\n`]);

/** What each reader's grep of the whole workspace may name, written out by hand so neither grep nor the judge vouches for it. */
const OPEN = ["areas/open.md", "projects/a/one.md", "projects/marked.md", "projects/plan.md"];
const EXPECTED = {
  owner: ["areas/health.md", "areas/lent-one.md", "areas/lent/x.md", "areas/marked.md", "areas/open.md", "projects/a/held.md", "projects/a/leads-only.md", "projects/a/one.md", "projects/leads/pay.md", "projects/marked.md", "projects/plan.md", "projects/secret/hidden.md", "tex/me.md", "zz-last-private.md"],
  member: OPEN,
  memberWithHandle: OPEN,
  lentNote: ["areas/lent-one.md", ...OPEN],
  lentFolder: ["areas/lent/x.md", ...OPEN],
  lead: ["areas/open.md", "projects/a/leads-only.md", "projects/a/one.md", "projects/leads/pay.md", "projects/marked.md", "projects/plan.md"],
  roomPerson: [...OPEN, "rooms/one/memory.md"],
  outsider: ["areas/lent-one.md"],
  outsiderWithNothing: [],
  chat: ["areas/lent/x.md"],
};

test("each reader is answered from the index with the notes they may see and no others", { skip }, async () => {
  const ws = await workspace([...NOTES, ...PADDING]);
  ws.settle();
  for (const [name, reader] of Object.entries(READERS)) {
    const answer = await ws.grep(reader, { pattern: "needle", limit: 500 });
    assert.equal(answer.indexed, true, `${name} is answered from the index, or this file proves nothing`);
    assert.deepEqual(answer.notes.map((note) => note.path).filter((path) => !path.includes("/pad/")), EXPECTED[name], name);
    for (const limit of [1, 2, 500]) await sameBothWays(ws, reader, { pattern: "needle", limit }, name);
    await sameBothWays(ws, reader, { pattern: "n", limit: 3 }, name);
  }
});

test("folders and `files` that name a hidden place answer as one that is not there", { skip }, async () => {
  const ws = await workspace([...NOTES, ...PADDING]);
  ws.settle();
  const hidden = [
    { folder: "projects/secret" }, { folder: "areas" }, { folder: "rooms/two" }, { folder: "archive/secret" }, { folder: "projects/a" },
    { files: "projects/secret/**" }, { files: "projects/secret/hidden.md" }, { files: "**/hidden.md" }, { files: "areas/**" }, { files: "projects/a/held.md" },
    { files: "rooms/**" }, { files: "archive/**" }, { files: "tex/*" }, { folder: "archive" }, { folder: "projects", files: "secret/*.md" }, { files: "zz-last-private.md" },
  ];
  for (const [name, reader] of Object.entries(READERS)) for (const where of hidden) for (const limit of [1, 500]) await sameBothWays(ws, reader, { pattern: "needle", limit, ...where }, name);
  const shape = ({ served, notes, read, encrypted, cursor, error }) => ({ served, notes, read, encrypted, cursor, error });
  for (const [there, nowhere] of [[{ folder: "projects/secret" }, { folder: "projects/secreu" }], [{ files: "projects/secret/hidden.md" }, { files: "projects/secret/hiddem.md" }], [{ files: "areas/health.md" }, { files: "areas/healti.md" }], [{ files: "projects/a/held.md" }, { files: "projects/a/helc.md" }]]) {
    for (const name of ["member", "memberWithHandle", "lentNote", "outsider", "chat"]) {
      const ask = { pattern: "needle", limit: 500 };
      assert.deepEqual(shape(await ws.grep(READERS[name], { ...ask, ...there })), shape(await ws.grep(READERS[name], { ...ask, ...nowhere })), `${name} ${JSON.stringify(there)}`);
    }
  }
});

test("a reader the object holds no rules for is served nothing, index or not", { skip }, async () => {
  const ws = await workspace([...NOTES, ...PADDING]);
  ws.settle();
  // A chat whose names are not known, and an outsider of a workspace that holds no guest rules.
  assert.deepEqual(await ws.grep({ scope: "team", groups: [READS_AS_CHAT], audience: "chat" }, { pattern: "needle" }), { served: false });
  const closed = await workspace([...NOTES, ...PADDING], { guest: null });
  closed.settle();
  assert.deepEqual(await closed.grep(READERS.outsider, { pattern: "needle" }), { served: false });
  const none = await workspace(NOTES, { rules: null, guest: null });
  for (const reader of [READERS.owner, READERS.member]) assert.deepEqual(await none.grep(reader, { pattern: "needle" }), { served: false });
});

test("a note hidden, opened, moved, renamed or taken away is judged as it is now, however far the index has got", { skip }, async () => {
  const version = (n, change) => {
    const rules = structuredClone(MEMBER_RULES);
    change(rules);
    return { ...rules, etag: `m.${n}`, accessVersion: n };
  };
  const base = [...NOTES, ...PADDING];
  const changes = {
    "made private by name": (ws) => ws.rules(version(2, (rules) => rules.notes.push({ path: "projects/plan.md", visibility: "private" }))),
    "its folder made private": (ws) => ws.rules(version(2, (rules) => { rules.folders[0].visibility = "private"; })),
    "made team by name": (ws) => ws.rules(version(2, (rules) => rules.notes.push({ path: "projects/secret/hidden.md", visibility: "team" }))),
    "a private folder made team": (ws) => ws.rules(version(2, (rules) => { rules.folders[1].visibility = "team"; })),
    "the grant taken back": async (ws) => {
      await ws.rules(version(2, (rules) => { rules.notes = rules.notes.filter((note) => note.visibility !== NOTE_TOKEN); }));
      await ws.rules({ ...GUEST_RULES, notes: [], etag: "m.2", accessVersion: 2 }, "guest");
    },
    "only the guest rules changed": (ws) => ws.rules({ ...GUEST_RULES, notes: [], etag: "m.2", accessVersion: 2 }, "guest"),
    "moved into a private folder": (ws) => ws.move("projects/plan.md", "projects/secret/plan.md"),
    "moved out of a private folder": (ws) => ws.move("projects/secret/hidden.md", "projects/hidden.md"),
    "moved out of the lent folder": (ws) => ws.move("areas/lent/x.md", "areas/x.md"),
    "moved into the lent folder": (ws) => ws.move("areas/health.md", "areas/lent/health.md"),
    "renamed onto a held name": (ws) => ws.move("projects/a/one.md", "projects/A/held.md"),
    "renamed off a held name": (ws) => ws.move("projects/a/held.md", "projects/a/held-no-more.md"),
    "moved into the trash": (ws) => ws.move("projects/plan.md", ".trash/plan.md"),
    archived: (ws) => ws.move("projects/plan.md", "archive/plan.md"),
    deleted: (ws) => ws.remove("projects/plan.md"),
    "its text erased": (ws) => ws.erase("projects/plan.md"),
    "locked where it is": (ws) => ws.write("projects/plan.md", LOCKED),
    "a needle written to a hidden note": (ws) => ws.write("projects/secret/new.md", "needle new\n"),
  };
  for (const [what, change] of Object.entries(changes)) {
    const ws = await workspace(base);
    ws.settle();
    await change(ws);
    await ws.write("projects/secret/later.md", "needle later\n");
    for (const stage of ["before", "partly", "after"]) {
      if (stage === "partly") ws.step(1);
      if (stage === "after") ws.settle();
      for (const name of ["owner", "memberWithHandle", "lentNote", "lentFolder", "outsider"]) {
        const reader = READERS[name];
        for (const [limit, where] of [[500, {}], [2, { folder: "projects" }]]) {
          const got = await sameBothWays(ws, reader, { pattern: "needle", limit, ...where }, `${what}, ${stage}, ${name}`);
          if (stage === "after") assert.equal(got[0].indexed, true, `${what}: answered from the index once it caught up`);
        }
      }
    }
  }
});

test("a note hidden between two pages is not on the second", { skip }, async () => {
  const hide = {
    rules: (ws) => ws.rules({ ...MEMBER_RULES, etag: "m.2", accessVersion: 2, notes: [...MEMBER_RULES.notes, { path: "projects/plan.md", visibility: "private" }] }),
    move: (ws) => ws.move("projects/plan.md", "projects/secret/plan.md"),
    remove: (ws) => ws.remove("projects/plan.md"),
  };
  for (const [what, change] of Object.entries(hide)) for (const settle of [false, true]) {
    const ws = await workspace([...NOTES, ...PADDING]);
    ws.settle();
    const all = await pages(ws, READERS.memberWithHandle, { pattern: "needle", limit: 1 }, {
      between: async (n) => {
        if (n !== 1) return;
        await change(ws);
        if (settle) ws.settle();
      },
    });
    const seen = all.flatMap((page) => page.notes.map((note) => note.path));
    assert.equal(seen.filter((path) => path.endsWith("/plan.md")).length, 0, `${what}, settled ${settle}: ${seen}`);
    assert.equal(new Set(seen).size, seen.length, "and no note twice");
    // The cursor's own note hidden: the reader goes on from where it was, and is told nothing of it.
    const first = await ws.grep(READERS.member, { pattern: "needle", limit: 1 });
    await ws.rules({ ...MEMBER_RULES, etag: "m.3", accessVersion: 3, folders: MEMBER_RULES.folders, notes: [{ path: first.cursor, visibility: "private" }] });
    if (settle) ws.settle();
    await sameBothWays(ws, READERS.member, { pattern: "needle", limit: 1, cursor: first.cursor });
  }
});

test("a note hidden while a grep waits its turn is not in the answer", { skip }, async () => {
  const many = Array.from({ length: 90 }, (_, n) => [`projects/many/${String(n).padStart(2, "0")}.md`, `needle ${n}\n`]);
  for (const settle of [false, true]) for (const name of ["owner", "memberWithHandle", "member"]) {
    const ws = await workspace([...NOTES, ...many]);
    ws.settle();
    const reader = READERS[name];
    let turns = 0;
    const answer = await grepHere(ws.store, judgeFor(ws.store.rows, reader), { pattern: "needle", limit: 500 }, {
      yieldTo: async () => {
        turns += 1;
        if (turns !== 1) return;
        // One already read and one still to come, for each way a note goes.
        for (const n of ["01", "88"]) await ws.move(`projects/many/${n}.md`, `rooms/two/${n}.md`);
        for (const n of ["02", "87"]) await ws.remove(`projects/many/${n}.md`);
        for (const n of ["03", "86"]) await ws.write(`projects/many/${n}.md`, LOCKED);
        await ws.write("rooms/two/new.md", "needle new\n");
        if (settle) ws.settle();
      },
    });
    assert.ok(turns > 0, "the grep gave way at least once");
    assert.equal(answer.indexed, true);
    const got = answer.notes.map((note) => note.path);
    const visible = visibleTo(ws, reader);
    assert.deepEqual(got.filter((path) => !visible.has(path)), [], `${name}, settled ${settle}`);
    assert.deepEqual(got.filter((path) => /(01|02|03|86|87|88)\.md$/.test(path)), [], `${name}, settled ${settle}`);
    assert.equal(got.filter((path) => path.startsWith("projects/many/")).length, 84);
  }
});

test("a cursor made up, or carried from another reader, says nothing of the note it names", { skip }, async () => {
  const ws = await workspace([...NOTES, ...PADDING]);
  ws.settle();
  const carried = (await pages(ws, READERS.owner, { pattern: "needle", limit: 1 })).map((page) => page.cursor).filter((cursor) => cursor !== null);
  const made = ["projects/secret/hidden.md", "projects/secret/hiddem.md", "projects/secret/", "areas/health.md", "zz-last-private.md", "zzzz", "0", "12", "\0", "\uffff", "projects/plan.md\0", "x".repeat(1_025), "' OR 1=1 --", "\ud800"];
  for (const name of ["member", "memberWithHandle", "lentNote", "outsider"]) {
    for (const cursor of [...carried, ...made]) {
      const reader = READERS[name];
      if (cursor.length <= 1_024) await sameBothWays(ws, reader, { pattern: "needle", limit: 2, cursor }, name);
    }
    // A hidden note's path, and the same path one letter on, where there is no note: the same answer.
    const at = await ws.grep(READERS[name], { pattern: "needle", limit: 2, cursor: "projects/secret/hidden.md" });
    const near = await ws.grep(READERS[name], { pattern: "needle", limit: 2, cursor: "projects/secret/hidden.mf" });
    assert.deepEqual(at, near, name);
  }
  // Not a text, or longer than a path: read from the start, as today.
  for (const cursor of [7, {}, ["projects/secret/hidden.md"], null, true, "x".repeat(1_025)]) {
    const [index, today] = [await ws.grep(READERS.member, { pattern: "needle", limit: 500, cursor }), await ws.grep(READERS.member, { pattern: "needle", limit: 500, cursor }, { indexed: false })];
    assert.deepEqual(linesOf(index), linesOf(today));
  }
});

function random(seed) {
  let state = seed;
  const next = () => ((state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
  return { next, of: (list) => list[Math.floor(next() * list.length)], upTo: (n) => Math.floor(next() * n) };
}

/** Two workspaces of one reader's: the same notes they may see, and `hidden(ws, n)` writing what they may not. */
async function twins(reader, shared, hidden, options = {}) {
  const pair = [];
  for (const side of [0, 1]) {
    const ws = await workspace([], options);
    const before = await hidden(side);
    // Hidden notes go in first and last, so their row numbers fall on both sides of the shared ones.
    for (const [path, text] of before.slice(0, Math.floor(before.length / 2))) await ws.write(path, text);
    for (const [path, text] of shared) await ws.write(path, text);
    for (const [path, text] of before.slice(Math.floor(before.length / 2))) await ws.write(path, text);
    const visible = visibleTo(ws, reader);
    for (const [path] of before) assert.equal(visible.has(path), false, `${path} was meant to be hidden`);
    for (const [path] of shared) assert.equal(visible.has(path), true, `${path} was meant to be seen`);
    pair.push(ws);
  }
  return pair;
}

const ASKS = [
  { pattern: "needle" }, { pattern: "needle", folder: "projects" }, { pattern: "needle", folder: "projects/a" }, { pattern: "hay" }, { pattern: "e" }, { pattern: "nowhere at all" },
  { pattern: "needle", files: "projects/**" }, { pattern: "nowhere at all", folder: "projects" }, { pattern: "needle", folder: "archive" }, { pattern: "needle|hay", regex: true }, { pattern: "needle\\nhay", regex: true },
];

/** The same answers, field for field, from both of a pair. */
async function sameFromBoth([left, right], reader, label, { indexed = true, limits = [1, 3, 500] } = {}) {
  for (const ask of ASKS) for (const limit of limits) {
    const strip = ({ queueWaitMs, ...rest }) => rest;
    const one = (await pages(left, reader, { ...ask, limit }, { indexed })).map(strip);
    const two = (await pages(right, reader, { ...ask, limit }, { indexed })).map(strip);
    if (indexed) assert.ok(one.every((page) => page.indexed === true), `${label}: not answered from the index, so this shows nothing`);
    assert.deepEqual(one, two, `${label}: an answer that depends on hidden notes, ${JSON.stringify({ ...ask, limit })}`);
  }
}

const SHARED = [
  ["projects/a/one.md", "needle one\n"], ["projects/a/two.md", "hay two\n"], ["projects/a/three.md", "hay\nneedle\nhay\n"],
  ["projects/b.md", "needle b\n"], ["projects/c.md", "hay c\n"], ["areas/open.md", "needle opened\n"], ["archive/old.md", "needle old\n"], ["projects/locked.md", LOCKED],
];

test("what a small folder answers does not say how many hidden notes are in it, or how long they are", { skip }, async () => {
  // A folder of a few notes is read whole and a larger one is not, so the line between the two must not count what
  // this reader may not see: `read` would say which side of it the folder fell.
  const crowds = {
    "none against many": (side) => (side === 0 ? [] : Array.from({ length: 40 }, (_, n) => [`projects/secret/${n}.md`, "quiet\n"])),
    // More than the index lists of a folder to find out whether it is small.
    "none against a crowd": (side) => (side === 0 ? [] : Array.from({ length: 90 }, (_, n) => [`projects/secret/${n}.md`, "quiet\n"])),
    "none against a few beside theirs": (side) => (side === 0 ? [] : [["projects/a/held.md", "quiet\n"], ["projects/a/leads-only.md", "quiet\n"], ...Array.from({ length: 6 }, (_, n) => [`projects/secret/${n}.md`, "quiet\n"])]),
    "a short one against a long one": (side) => [["projects/a/held.md", side === 0 ? "quiet\n" : "quiet and long\n".repeat(20_000)]],
  };
  for (const [what, hidden] of Object.entries(crowds)) for (const name of ["member", "memberWithHandle"]) {
    const pair = await twins(READERS[name], SHARED, hidden);
    await sameFromBoth(pair, READERS[name], `${what}, ${name}, today`, { indexed: false, limits: [3] });
    for (const ws of pair) ws.settle();
    await sameFromBoth(pair, READERS[name], `${what}, ${name}`);
  }
});

test("a hidden note's name cannot be spelled out by moving a cursor past it", { skip }, async () => {
  // Whatever a reader passes as the cursor, their answer steps only at notes they may see: were it to step at a hidden
  // one (by counting it, say), its path could be found a letter at a time.
  const hidden = Array.from({ length: 80 }, (_, n) => [`projects/secret/${String(n).padStart(2, "0")}-codename.md`, "quiet\n"]);
  const shared = [["projects/y.md", "needle y\n"], ["projects/z.md", "hay z\n"]];
  const { rules, overrides } = parsedRules(MEMBER_RULES);
  for (const name of ["member", "memberWithHandle"]) {
    const reader = READERS[name];
    const ws = await workspace([...hidden, ...shared]);
    ws.settle();
    const told = async (cursor) => (await toolGrepNotes({ objectGrep: (ask) => ws.grep(reader, ask) }, "team", rules, overrides, { grep: "needle", prefix: "projects", limit: 1, cursor })).content[0].text;
    const first = await told("projects/secret/");
    for (const [path] of hidden) assert.equal(await told(path), first, `${name}: the answer from ${path} on is not the one from the folder on`);
  }
});

test("a hidden match after the last one shown is not told by a cursor, nor one before it by a count", { skip }, async () => {
  const places = ["areas/a.md", "projects/a/held.md", "projects/secret/n.md", "projects/zz/n.md", "zz.md"];
  const rules = { ...MEMBER_RULES, folders: [...MEMBER_RULES.folders, { prefix: "projects/zz", visibility: "private" }] };
  for (const name of ["memberWithHandle", "lentNote"]) for (const place of places) {
    const pair = await twins(READERS[name], [...SHARED, ...PADDING], (side) => [[place, side === 0 ? "quiet\n" : "needle hay e\n".repeat(50)]], { rules });
    for (const ws of pair) ws.settle();
    await sameFromBoth(pair, READERS[name], `${name}, ${place}`, { limits: [2] });
  }
});

test("over random hidden notes, nothing in any reader's answer changes", { skip }, async () => {
  const hiddenPlaces = { member: ["areas", "projects/secret", "projects/leads", "rooms/one", "archive/secret", "zz", "0"], lentNote: ["areas", "areas/lent", "projects/secret", "rooms/two", "archive/secret", "zz"], lead: ["areas", "areas/lent", "projects/secret", "rooms/one", "zz"], roomPerson: ["rooms/two", "areas", "projects/secret"], owner: ["rooms/one", "rooms/two"] };
  for (const seed of [11, 12]) for (const [name, places] of Object.entries(hiddenPlaces)) {
    const pick = random(seed);
    const body = () => Array.from({ length: 1 + pick.upTo(8) }, () => pick.of(["needle", "hay", "the", "needle hay", "", "e"])).join("\n");
    const shared = Array.from({ length: 25 }, (_, n) => [`${pick.of(["projects/a", "projects/b", "projects", "archive"])}/s${n}.md`, pick.next() < 0.1 ? LOCKED : body()]);
    const hidden = () => Array.from({ length: pick.upTo(30) }, (_, n) => [`${pick.of(places)}/h${n}.md`, pick.next() < 0.15 ? LOCKED : body().repeat(pick.of([1, 1, 400]))]);
    const pair = await twins(READERS[name], shared, hidden);
    await sameFromBoth(pair, READERS[name], `seed ${seed}, ${name}, today`, { indexed: false, limits: [3] });
    for (const ws of pair) ws.settle();
    await sameFromBoth(pair, READERS[name], `seed ${seed}, ${name}`, { limits: [2, 500] });
    // And with hidden notes changed since, too few to send the grep back to reading every note.
    for (const ws of pair) for (const [path] of (await hidden()).slice(0, 5)) await ws.write(path, body());
    await sameFromBoth(pair, READERS[name], `seed ${seed}, ${name}, hidden notes just changed`, { limits: [2] });
  }
});

test("over random trees, rules, readers and edits, the index answers what reading every note answers", { skip }, async () => {
  const folders = ["projects", "projects/a", "projects/a/b", "projects/secret", "areas", "areas/lent", "archive", "archive/secret", "rooms/one", "0", "zz"];
  const visibilities = ["team", "team", "private", "private", "@leads", NOTE_TOKEN, FOLDER_TOKEN, "@kemi"];
  let fromIndex = 0;
  for (const seed of [21, 22, 23, 24]) {
    const pick = random(seed);
    let version = 1;
    let made = 0;
    const freshPath = () => `${pick.of(folders)}/n${(made += 1)}.md`;
    const body = () => (pick.next() < 0.08 ? LOCKED : Array.from({ length: 1 + pick.upTo(20) }, () => pick.of(["needle", "NEEDLE", "nee<!--c:ab12-->dle<!--/c:ab12-->", "hay", "", "e needle e", "日本 needle"])).join("\n"));
    const ws = await workspace([], { rules: null, guest: null });
    const held = () => [...ws.numbers.keys()];
    const rules = () => ({
      accessVersion: version, etag: `m.${version}`,
      folders: folders.filter(() => pick.next() < 0.7).map((prefix) => ({ prefix, visibility: pick.of(visibilities) })).concat(pick.next() < 0.5 ? [{ prefix: "rooms", visibility: SEALED }, { prefix: "rooms/one", visibility: SEALED_ROOM }] : []),
      notes: held().filter(() => pick.next() < 0.15).map((path) => ({ path: pick.next() < 0.2 ? path.toUpperCase().replace(/\.MD$/, ".md") : path, visibility: pick.of(visibilities) })),
    });
    const guestOf = (member) => ({ ...member, folders: member.folders.map((rule) => (rule.visibility === "team" ? { ...rule, visibility: "private" } : rule)), notes: member.notes.map((rule) => (rule.visibility === "team" ? { ...rule, visibility: "private" } : rule)) });
    const putRules = async () => {
      version += 1;
      const next = rules();
      await ws.rules(next);
      await ws.rules(guestOf(next), "guest");
    };
    for (let n = 0; n < 60; n += 1) await ws.write(freshPath(), body(), { tex: pick.next() < 0.1 });
    await putRules();
    ws.settle();
    for (let round = 0; round < 5; round += 1) {
      for (let change = 0; change < 8; change += 1) {
        const what = pick.next();
        const path = pick.of(held());
        if (what < 0.3) await ws.move(path, freshPath());
        else if (what < 0.4) await ws.remove(path);
        else if (what < 0.5) await ws.write(freshPath(), body());
        else if (what < 0.55) await ws.erase(path);
        else await ws.write(path, body());
      }
      if (round % 2 === 0) await putRules();
      for (const stage of ["before", "partly", "after"]) {
        if (stage === "partly") ws.step(1 + pick.upTo(6));
        if (stage === "after") ws.settle();
        for (const [name, reader] of Object.entries(READERS)) {
          const ask = { pattern: pick.of(["needle", "e", "hay", "needle"]), ...pick.of([{}, {}, { folder: pick.of(folders) }, { files: pick.of(["projects/**", "**/n1*.md", "areas/*", pick.of(held())]) }, { cursor: pick.of(held()) }]), limit: pick.of([1, 5, 500]) };
          const got = await sameBothWays(ws, reader, ask, `seed ${seed}, round ${round}, ${stage}, ${name}`);
          fromIndex += got.filter((page) => page.indexed === true).length;
        }
      }
    }
  }
  assert.ok(fromIndex > 500, `only ${fromIndex} pages came from the index, too few to say anything`);
});

/** The statements and bytes one grep takes, every page of it. */
async function workOf(ws, reader, ask, options) {
  ws.sql.work.statements.length = 0;
  ws.sql.work.bytes = 0;
  const answered = await pages(ws, reader, ask, options);
  assert.ok(answered.every((page) => page.indexed === true), "not answered from the index, so its work shows nothing");
  return { statements: ws.sql.work.statements.length, bytes: ws.sql.work.bytes, texts: ws.sql.work.statements.filter((query) => /FROM (tex_)?chunks/.test(query)).length, asked: [...ws.sql.work.statements] };
}
const guessed = (word) => (side) => Array.from({ length: 60 }, (_, n) => [`projects/secret/${n}.md`, `the word is ${side === 0 ? "?".repeat(word.length) : word}\n`]);

test("with no names held, the work a grep takes does not depend on what private notes say", { skip }, async () => {
  const pair = await twins(READERS.member, [...SHARED, ...PADDING], guessed("xylophone"));
  for (const ws of pair) ws.settle();
  for (const ask of [{ pattern: "xylophone" }, { pattern: "xylophone", folder: "projects" }, { pattern: "xylophone|needle", regex: true }, { pattern: "xylophone", files: "projects/secret/**" }]) {
    const [without, holding] = [await workOf(pair[0], READERS.member, ask), await workOf(pair[1], READERS.member, ask)];
    assert.deepEqual(holding, without, JSON.stringify(ask));
    assert.equal(holding.asked.some((query) => query.includes("ws_grep_private")), false, "no private table is asked");
  }
});

test("nor does it for a member whose handle nothing here is shared with", { skip }, async () => {
  // Every signed-in member holds their own handle, so this is the plain member, and `no names held` is nobody real.
  // A reader a note really is shared with does ask the private tables: how many private notes hold a word then shows
  // in the statements run and bytes read (never in the answer), which reading every note does not do.
  const pair = await twins(READERS.memberWithHandle, [...SHARED, ...PADDING], guessed("xylophone"));
  for (const ws of pair) ws.settle();
  for (const ask of [{ pattern: "xylophone" }, { pattern: "xylophone", folder: "projects" }]) {
    assert.deepEqual(await workOf(pair[1], READERS.memberWithHandle, ask), await workOf(pair[0], READERS.memberWithHandle, ask), JSON.stringify(ask));
  }
});

test("nor on notes under a team rule that a sealed folder or a dot folder closes to everyone", { skip }, async () => {
  const rules = { ...MEMBER_RULES, folders: [...MEMBER_RULES.folders, { prefix: "rooms/open", visibility: "team" }] };
  for (const place of ["rooms/open", "projects/.kept"]) {
    const hidden = (side) => guessed("xylophone")(side).map(([path, text]) => [path.replace("projects/secret", place), text]);
    const pair = await twins(READERS.member, [...SHARED, ...PADDING], hidden, { rules });
    for (const ws of pair) ws.settle();
    assert.deepEqual(await workOf(pair[1], READERS.member, { pattern: "xylophone" }), await workOf(pair[0], READERS.member, { pattern: "xylophone" }), place);
  }
});

test("no reader's grep reads the text of a note they may not see", { skip }, async () => {
  for (const name of ["member", "memberWithHandle", "lentNote", "lead"]) {
    const pair = await twins(READERS[name], [...SHARED, ...PADDING], guessed("xylophone"));
    for (const ws of pair) ws.settle();
    const [without, holding] = [await workOf(pair[0], READERS[name], { pattern: "xylophone" }), await workOf(pair[1], READERS[name], { pattern: "xylophone" })];
    assert.equal(holding.texts, without.texts, name);
  }
});

test("many hidden notes changed at once give nothing but where the answer came from", { skip }, async () => {
  // Past `FRESH_NOTES` waiting changes the index stands aside, whoever made them, so `indexed` can say that somebody
  // changed that many notes. The lines are the same, and nothing else follows from it.
  const pair = await twins(READERS.member, [...SHARED, ...PADDING], () => [["projects/secret/first.md", "quiet\n"]]);
  for (const ws of pair) ws.settle();
  for (let n = 0; n <= FRESH_NOTES; n += 1) await pair[1].write(`projects/secret/burst${n}.md`, "needle\n");
  const [calm, busy] = [await ws1(pair[0]), await ws1(pair[1])];
  assert.deepEqual(linesOf(busy), linesOf(calm));
  assert.equal(calm.indexed, true);
  assert.equal(busy.indexed, undefined);
  assert.equal(busy.total, SHARED.length - 1 + PADDING.length, "and what today's grep counts is what this reader may see");
  function ws1(ws) {
    return ws.grep(READERS.member, { pattern: "needle", limit: 500 });
  }
});
