// The workspace object's meaning index keeps the passages an edit did not change (src/workspaceStore/meaningIndex.js
// `keep`): they are not sent to the model or written again, and they take the note's path, visibility and their place in
// it, in the table, in memory and in the packed copy. After any edit the index is what one built from nothing is.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { savepoints } from "./durableSqlite.mjs";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { LAYOUT, quantized, signBits, workspaceMeaning } from "../src/workspaceStore/meaningIndex.js";
import { MEANING_DIMENSIONS, MEANING_MODEL } from "../src/search/meaning/embed.js";
import { meaningPassages, passageHash } from "../src/search/meaning/project.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

const ID = "0199a000-0000-7000-8000-000000000001";
const KEY = `notes/${ID}.md`;
const SHARED = [{ prefix: "plans", visibility: "team" }];

/** A fingerprint of the exact text: any other text has another one. */
function fingerprint(text) {
  const vector = new Array(MEANING_DIMENSIONS).fill(0.001);
  for (let i = 0; i < text.length; i += 1) vector[(text.charCodeAt(i) * 31 + i) % MEANING_DIMENSIONS] += i % 3 === 0 ? -1 : 1;
  return vector;
}

function world() {
  const db = new DatabaseSync(":memory:");
  let writes = [];
  let stopAt = 0;
  const sql = {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      if (!/^(SAVEPOINT|RELEASE|ROLLBACK)/.test(query) && stopAt > 0 && (stopAt -= 1) === 0) throw new Error("a write that stops");
      const { changes } = statement.run(...binds);
      if (changes > 0) writes.push(query.trim());
      return { toArray: () => [] };
    },
  };
  let at = 1_000;
  let access = 0;
  let sent = [];
  const embed = async (texts) => {
    sent.push(...texts);
    await embed.before?.();
    return texts.map(fingerprint);
  };
  const objects = texObjects(sql, { now: () => (at += 1) });
  const rows = workspaceRows(sql);
  const open = () => workspaceMeaning(sql, { rows, objects, embed, together: savepoints(sql) });
  const made = { meaning: open() };
  const query = (text) => sql.exec(text).toArray().map((row) => ({ ...row }));
  return Object.assign(made, {
    sql,
    objects,
    rows,
    embed,
    open,
    query,
    place: (path) => rows.put([{ id: "r1", noteId: ID, path, kind: "file", storageKey: KEY, at: (at += 1) }]),
    share: (folders) => rows.putRules({ etag: `m${(access += 1)}`, accessVersion: access, folders, notes: [] }),
    /** Build with the `n`th write failing: whether there was one. */
    async stopped(n) {
      stopAt = n;
      try {
        await made.meaning.catchUp();
        return false;
      } catch (error) {
        assert.equal(error.message, "a write that stops");
        return true;
      } finally {
        stopAt = 0;
      }
    },
    /** Build, and say what was sent to the model and which statements wrote to the passages' table. */
    async build() {
      writes = [];
      sent = [];
      assert.deepEqual(await made.meaning.catchUp(), { waiting: 0 });
      return { sent, wrote: writes.filter((text) => /^(INSERT INTO|UPDATE|DELETE FROM) ws_meaning_passages\b/.test(text)).map((text) => text.split(" ")[0]) };
    },
    /** Every passage and the row it belongs to, less the ids they were given. */
    held: () => ({
      passages: query("SELECT row_id, path, chunk, tier, bits, q, scale, hash FROM ws_meaning_passages ORDER BY chunk"),
      rows: query("SELECT row_id, path, etag, tier FROM ws_meaning_held"),
    }),
  });
}

/** What `meaning` answers for the note's own passages, by tier, less the ids. */
const answers = (meaning, texts) => texts.flatMap((text) => [null, ["team"], ["private"]].map((tiers) => {
  const asked = meaning.query(fingerprint(text), { tiers });
  assert.equal(asked.served, true);
  return asked.matches.map(({ path, chunk, tier, score }) => ({ path, chunk, tier, score }));
}));

async function fresh(path, folders, text) {
  const made = world();
  made.share(folders);
  made.place(path);
  await made.objects.put(KEY, text);
  await made.build();
  return made;
}

const line = (n) => `Paragraph ${n} says a few ordinary words about lantern ${n * 7} and who carries it by when.`;
const long = (n, title = "Plan") => `# ${title}\n\n${Array.from({ length: n }, (_, i) => line(i)).join("\n\n")}\n`;

// Sabotage, each fails here: leave the path, the tier or the chunk out of a standing passage's UPDATE; do not set it in
// `held`; keep the spare passages; pack the copy before the passages are written.
test("after every kind of change the index is, in the table, in memory and in the packed copy, what one built from nothing is", { skip }, async () => {
  const kept = world();
  let path = "plans/a.md";
  let folders = SHARED;
  let text = long(120);
  kept.share(folders);
  kept.place(path);
  await kept.objects.put(KEY, text);
  await kept.build();
  answers(kept.meaning, ["warm"]);
  const first = meaningPassages(path, text)[0].slice("Plan\n\n".length);
  const steps = [
    ["a word changed in the middle", () => (text = text.replace("Paragraph 60 says", "Paragraph 60 sayz"))],
    ["a line added at the end", () => (text += "\nthe last line\n")],
    ["a line put in near the top", () => (text = text.replace(line(1), `${line(1)}\n\nA new line.`))],
    ["a new title over the same words", () => (text = text.replace("# Plan", "# Other"))],
    // Passages are cut every 1,350 characters, so taking that many out moves the rest up one place whole.
    ["one passage's worth taken out, so the others move up", () => {
      const at = text.indexOf("Paragraph");
      text = text.slice(0, at) + text.slice(at + 1_350);
    }],
    ["renamed", () => kept.place((path = "plans/b.md"))],
    ["changed, renamed and made private at once", () => {
      text = text.replace("Paragraph 70 says", "Paragraph 70 sayz");
      kept.place((path = "own/c.md"));
      kept.share((folders = []));
    }],
    ["changed and shared at once", () => {
      text += "\nshared now\n";
      kept.share((folders = [{ prefix: "own", visibility: "team" }]));
    }],
    ["a passage once", () => (text = `# Other\n\n${first.slice(0, 1_350).repeat(2)}`)],
    ["the same passage twice", () => (text = `# Other\n\n${first.slice(0, 1_350).repeat(3)}`)],
    ["cut to one line", () => (text = "# Plan\n\nshort\n")],
    ["long again", () => (text = long(90))],
  ];
  for (const [name, change] of steps) {
    const before = text;
    change();
    if (text !== before) await kept.objects.put(KEY, text);
    await kept.build();
    const other = await fresh(path, folders, text);
    assert.deepEqual(kept.held(), other.held(), `${name}: the table`);
    const asks = [...meaningPassages(path, text).slice(0, 3), "lantern"];
    const right = answers(other.meaning, asks);
    assert.deepEqual(answers(kept.meaning, asks), right, `${name}: in memory`);
    // An object just woken reads the packed copy, and only that.
    const read = [];
    const exec = kept.sql.exec;
    kept.sql.exec = (query, ...binds) => (read.push(query), exec(query, ...binds));
    const woken = kept.open();
    assert.deepEqual(answers(woken, asks), right, `${name}: the packed copy`);
    kept.sql.exec = exec;
    assert.equal(read.some((query) => /SELECT id, path, chunk, tier, bits FROM ws_meaning_passages$/.test(query)), false, `${name}: the copy adds up`);
  }
});

// Sabotage: answer `null` for every passage in `matched` and each edit sends and writes all of them.
test("only the passages an edit changed are sent to the model and written", { skip }, async () => {
  const text = long(120);
  const kept = await fresh("plans/a.md", SHARED, text);
  const count = kept.held().passages.length;
  assert.ok(count >= 8, `a note of several passages (${count})`);

  await kept.objects.put(KEY, `${text}\nthe last line\n`);
  const added = await kept.build();
  assert.deepEqual(added.sent, meaningPassages("plans/a.md", `${text}\nthe last line\n`).slice(-1));
  assert.deepEqual(added.wrote, ["UPDATE"]);

  await kept.objects.put(KEY, text.replace("# Plan", "# Other"));
  const titled = await kept.build();
  assert.equal(titled.sent.length, count, "the title is in every passage's text, so every passage is made again");
  assert.deepEqual(titled.wrote, Array(count).fill("UPDATE"));

  const at = text.indexOf("Paragraph");
  await kept.objects.put(KEY, `${text.slice(0, at)}${text.slice(at + 1_350)}`.replace("# Plan", "# Other"));
  const moved = await kept.build();
  assert.deepEqual(moved.sent, [], "every passage left is one it had, one place up");
  assert.deepEqual(moved.wrote.toSorted(), ["DELETE", ...Array(count - 1).fill("UPDATE")]);
});

// Sabotage: leave a removed passage in `held` and the ones cut here take every place a query looks at.
test("passages cut from many notes are gone from memory too, and take no place in an answer", { skip }, async () => {
  const text = long(700);
  const kept = await fresh("plans/a.md", SHARED, "# Plan\n\nshort\n");
  const others = Array.from({ length: 10 }, (_, i) => `0199a000-0000-7000-8000-0000000001${String(i).padStart(2, "0")}`);
  const putAll = async (body) => {
    for (const id of others) await kept.objects.put(`notes/${id}.md`, body);
    await kept.build();
  };
  others.forEach((id, i) => kept.rows.put([{ id: `o${i}`, noteId: id, path: `plans/o${i}.md`, kind: "file", storageKey: `notes/${id}.md`, at: 5_000 + i }]));
  await putAll(text);
  // As far as can be from the short notes, so any passage left behind is nearer.
  const asked = fingerprint("Plan\n\nshort").map((value) => -value);
  kept.meaning.query(asked);
  assert.ok(kept.held().passages.length > 400, "more passages than a query scores");
  await putAll("# Plan\n\nshort\n");
  assert.equal(kept.meaning.query(asked).matches.length, 11, "each note's one passage");
});

test("the hash is of the model and the exact text sent, title included", async () => {
  const [one] = meaningPassages("plans/a.md", "# Plan\n\nlantern");
  const [two] = meaningPassages("plans/a.md", "# Other\n\nlantern");
  assert.notEqual(await passageHash(one), await passageHash(two));
  assert.equal(await passageHash("a\u0000b"), await passageHash("a b"), "a control character is sent as a space");
  const { createHash } = await import("node:crypto");
  assert.equal(await passageHash("lantern"), createHash("sha256").update(`${MEANING_MODEL}\nlantern`).digest("hex"));
});

test("a new model comes with a new layout, which empties the index", () => {
  assert.deepEqual({ model: MEANING_MODEL, dimensions: MEANING_DIMENSIONS, layout: LAYOUT }, { model: "@cf/baai/bge-m3", dimensions: 1024, layout: "1" }, "change LAYOUT in meaningIndex.js with the model, then this line: two models' fingerprints must never sit in one index");
});

test("an index from before the hash answers as it did, and is made again a note at a time as its notes change", { skip }, async () => {
  const text = long(120);
  const kept = await fresh("plans/a.md", SHARED, text);
  const right = answers(kept.meaning, ["lantern"]);
  kept.sql.exec("ALTER TABLE ws_meaning_passages DROP COLUMN hash");
  kept.meaning = kept.open();
  assert.deepEqual(answers(kept.meaning, ["lantern"]), right);
  assert.deepEqual((await kept.build()).sent, [], "nothing is sent for a note that did not change");

  const count = kept.held().passages.length;
  await kept.objects.put(KEY, `${text}\nthe last line\n`);
  assert.equal((await kept.build()).sent.length, count, "its first change sends every passage, as before");
  await kept.objects.put(KEY, `${text}\nanother last line\n`);
  assert.equal((await kept.build()).sent.length, 1, "and the next only its own");
});

// The code from before the hash, on the same tables: a changed text deletes the row's passages and adds them with none, and
// a moved or re-tiered note has its path and tier rewritten in place.
// Sabotage: match a passage by its place where it has no hash, and the old code's fingerprints stand for new words.
test("new code, then the code before it, then new again: no fingerprint is ever trusted for other words", { skip }, async () => {
  const text = long(120);
  const kept = await fresh("plans/a.md", SHARED, text);
  const old = {
    async edited(path, body) {
      await kept.objects.put(KEY, body);
      kept.sql.exec("DELETE FROM ws_meaning_passages WHERE row_id = ?", "r1");
      const passages = [];
      meaningPassages(path, body).forEach((passage, chunk) => {
        const vector = fingerprint(passage);
        const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
        const { q, scale } = quantized(Float32Array.from(vector, (value) => value / norm));
        const bits = new Uint8Array(signBits(vector).buffer);
        kept.sql.exec("INSERT INTO ws_meaning_passages (row_id, path, chunk, tier, bits, q, scale) VALUES (?, ?, ?, ?, ?, ?, ?)", "r1", path, chunk, "team", bits, new Uint8Array(q.buffer), scale);
        passages.push({ id: kept.query("SELECT last_insert_rowid() AS id")[0].id, chunk, bits });
      });
      const ids = new Uint8Array(Float64Array.from([passages.length, ...passages.flatMap(({ id, chunk }) => [id, chunk])]).buffer);
      kept.sql.exec("UPDATE ws_meaning_held SET path = ?, etag = ?, ids = ?, bits = ? WHERE row_id = ?", path, kept.objects.head(KEY).etag, ids, Buffer.concat(passages.map(({ bits }) => bits)), "r1");
    },
    moved(path) {
      kept.place(path);
      kept.sql.exec("UPDATE ws_meaning_passages SET path = ? WHERE row_id = ?", path, "r1");
      kept.sql.exec("UPDATE ws_meaning_held SET path = ? WHERE row_id = ?", path, "r1");
    },
  };
  const count = kept.held().passages.length;

  old.moved("plans/b.md");
  kept.meaning = kept.open();
  const edited = `${text}\none\n`;
  await kept.objects.put(KEY, edited);
  assert.equal((await kept.build()).sent.length, 1, "a move by the old code leaves each hash with its fingerprint");
  assert.deepEqual(kept.held(), (await fresh("plans/b.md", SHARED, edited)).held());

  const turned = text.replaceAll("lantern", "harbor");
  await old.edited("plans/b.md", turned);
  kept.meaning = kept.open();
  await kept.objects.put(KEY, edited);
  assert.equal((await kept.build()).sent.length, count, "nothing the old code wrote stands");
  assert.deepEqual(kept.held(), (await fresh("plans/b.md", SHARED, edited)).held(), "and the text from before it is made again");
});

// Sabotage: re-tier in `settleRow` only where the text is the same, as before, and the old passage answers a team query.
test("a note changed and made private at once leaves the team tier at the next query, before the model has its new text", { skip }, async () => {
  const text = long(120);
  const kept = await fresh("plans/a.md", SHARED, text);
  const found = (tier) => kept.meaning.query(fingerprint("lantern"), { tiers: [tier] }).matches;
  assert.ok(found("team").length > 0);
  await kept.objects.put(KEY, `${text}\nchanged\n`);
  kept.place("own/a.md");
  kept.share([]);
  assert.deepEqual(found("team"), []);
  assert.ok(found("private").length > 0, "still found by its last text, at its new tier");
  assert.deepEqual([...new Set(found("private").map(({ path }) => path))], ["own/a.md"]);
  assert.deepEqual(answers(kept.open(), ["lantern"]), answers(kept.meaning, ["lantern"]), "in the packed copy too");
  await kept.build();
  assert.deepEqual(kept.held(), (await fresh("own/a.md", [], `${text}\nchanged\n`)).held());
});

// Sabotage: take the note's new tier in `settleRow` whatever its text, and the team query finds the old passage.
test("a note changed and shared at once is found by the team only by its new text", { skip }, async () => {
  const kept = await fresh("own/a.md", SHARED, "# Plan\n\nlantern\n");
  const found = (tier) => kept.meaning.query(fingerprint("lantern"), { tiers: [tier] }).matches.map(({ path }) => path);
  assert.deepEqual([found("team"), found("private")], [[], ["own/a.md"]]);
  await kept.objects.put(KEY, "# Plan\n\nother\n");
  kept.place("plans/a.md");
  assert.deepEqual([found("team"), found("private")], [[], ["plans/a.md"]], "moved, and not yet the team's");
  assert.deepEqual(answers(kept.open(), ["lantern"]), answers(kept.meaning, ["lantern"]), "in the packed copy too");
  await kept.build();
  assert.deepEqual([found("team"), found("private")], [["plans/a.md"], []]);
  assert.deepEqual(kept.held(), (await fresh("plans/a.md", SHARED, "# Plan\n\nother\n")).held());
  // With the same text it is the team's at the next query.
  const same = await fresh("own/a.md", SHARED, "# Plan\n\nlantern\n");
  same.place("plans/a.md");
  assert.deepEqual(same.meaning.query(fingerprint("lantern"), { tiers: ["team"] }).matches.map(({ path }) => path), ["plans/a.md"]);
});

test("a note changed again while the model answers keeps what it had until the next build", { skip }, async () => {
  const text = long(120);
  const kept = await fresh("plans/a.md", SHARED, text);
  const before = kept.held();
  await kept.objects.put(KEY, `${text}\none\n`);
  kept.embed.before = async () => {
    kept.embed.before = null;
    await kept.objects.put(KEY, `${text}\ntwo\n`);
  };
  assert.equal((await kept.meaning.catchUp()).waiting > 0, true);
  assert.deepEqual(kept.held(), before);
  await kept.build();
  assert.deepEqual(kept.held(), (await fresh("plans/a.md", SHARED, `${text}\ntwo\n`)).held());
});

// Sabotage, each fails here: write a note outside `whole`; take it off the log before the model is asked, or outside the
// step that writes it; keep `held` after a failure.
test("a build that stops at any write leaves the note as it was or whole, in memory too, and the next one goes on from there", { skip }, async () => {
  const before = long(60);
  const after = `# Plan\n\n${line(900)}\n\n${before}${line(901)}\n`;
  const changes = [
    ["changed", async (kept) => (await kept.objects.put(KEY, after), ["plans/a.md", after])],
    ["renamed", async (kept) => (kept.place("plans/b.md"), ["plans/b.md", before])],
    ["cut and renamed", async (kept) => (kept.place("plans/b.md"), await kept.objects.put(KEY, "# Plan\n\nshort\n"), ["plans/b.md", "# Plan\n\nshort\n"])],
    ["emptied", async (kept) => (await kept.objects.put(KEY, ""), ["plans/a.md", ""])],
    ["removed", async (kept) => (await kept.objects.delete(KEY), [null, null])],
  ];
  for (const [name, change] of changes) {
    for (let n = 1, more = true; more; n += 1) {
      const kept = await fresh("plans/a.md", SHARED, before);
      const asks = [...meaningPassages("plans/a.md", before).slice(0, 2), "lantern"];
      answers(kept.meaning, asks);
      const [path, text] = await change(kept);
      more = await kept.stopped(n);
      if (!more) assert.ok(n > 2, `${name}: every write was stopped in turn (${n})`);
      // The note's own row and its passages are of one build: its packed copy, path and tier are theirs.
      const passages = kept.query("SELECT path, tier, bits FROM ws_meaning_passages ORDER BY id");
      const rows = kept.query("SELECT path, tier, bits FROM ws_meaning_held");
      assert.equal(passages.every((passage) => passage.path === rows[0]?.path && passage.tier === rows[0]?.tier), true, `${name}, write ${n}: one path and tier`);
      assert.deepEqual(Buffer.concat(rows.map(({ bits }) => bits ?? new Uint8Array())), Buffer.concat(passages.map(({ bits }) => bits)), `${name}, write ${n}: the packed copy`);
      // Memory is what the tables hold: what an object just woken answers from.
      assert.deepEqual(answers(kept.meaning, asks), answers(kept.open(), asks), `${name}, write ${n}: in memory`);
      await kept.build();
      const right = path === null ? { passages: [], rows: [] } : (await fresh(path, SHARED, text)).held();
      assert.deepEqual(kept.held(), right, `${name}, write ${n}: the next build`);
    }
  }
});

// Sabotage: write a note outside `whole`.
test("the tables and the answers agree, whichever write stopped", { skip }, async () => {
  const text = long(60);
  const asks = [...meaningPassages("plans/a.md", text).slice(0, 2), "lantern"];
  const right = await fresh("plans/a.md", SHARED, text);
  const changes = [
    ["the rules", (kept) => kept.share([]), (kept) => kept.share(SHARED)],
    ["the folder", (kept) => kept.place("own/a.md"), (kept) => kept.place("plans/a.md")],
  ];
  for (const [name, change, undo] of changes) {
    for (let n = 1, more = true; more; n += 1) {
      const kept = await fresh("plans/a.md", SHARED, text);
      change(kept);
      more = await kept.stopped(n);
      if (!more) assert.ok(n > 2, `${name}: every write was stopped in turn (${n})`);
      undo(kept);
      assert.deepEqual(answers(kept.meaning, asks), answers(right.meaning, asks), `${name}, write ${n}: the answers`);
      assert.deepEqual(kept.held(), right.held(), `${name}, write ${n}: the tables`);
    }
  }
});

// Sabotage: throw at the first note that fails and the second is not written.
test("a note whose write fails does not hold back the others of its round", { skip }, async () => {
  const kept = await fresh("plans/a.md", SHARED, "# Plan\n\nshort\n");
  const other = "0199a000-0000-7000-8000-000000000002";
  await kept.objects.put(KEY, "# Plan\n\nchanged\n");
  kept.rows.put([{ id: "r2", noteId: other, path: "plans/z.md", kind: "file", storageKey: `notes/${other}.md`, at: 9_000 }]);
  await kept.objects.put(`notes/${other}.md`, "# Other\n\nsecond\n");
  const exec = kept.sql.exec;
  // Whichever of the two is written first is the one that fails.
  let failing = null;
  kept.sql.exec = (query, ...binds) => {
    if (/^\s*(INSERT INTO|UPDATE) ws_meaning_passages\b/.test(query) && (failing ??= binds.find((bind) => /^plans\//.test(bind))) !== null && binds.includes(failing)) throw new Error("a write that stops");
    return exec(query, ...binds);
  };
  await assert.rejects(kept.meaning.catchUp(), /a write that stops/);
  kept.sql.exec = exec;
  assert.ok(failing !== null);
  assert.deepEqual((await kept.build()).sent, failing === "plans/a.md" ? meaningPassages(failing, "# Plan\n\nchanged\n") : meaningPassages(failing, "# Other\n\nsecond\n"), "only the one that failed is asked about again");
  assert.equal(kept.held().rows.length, 2);
});

// Sabotage: take a note off the log before the model is asked and it is never indexed.
test("an object that restarts while the model answers still indexes the note", { skip }, async () => {
  const kept = await fresh("plans/a.md", SHARED, "# Plan\n\nshort\n");
  const text = "# Plan\n\nchanged\n";
  await kept.objects.put(KEY, text);
  let reached;
  const entered = new Promise((resolve) => (reached = resolve));
  kept.embed.before = () => (reached(), new Promise(() => {}));
  void kept.meaning.catchUp();
  await entered;
  assert.equal(kept.meaning.state().waiting, 0, "a note in hand waits for no other build");
  kept.embed.before = undefined;
  kept.meaning = kept.open();
  assert.deepEqual((await kept.build()).sent, meaningPassages("plans/a.md", text));
  assert.deepEqual(kept.held(), (await fresh("plans/a.md", SHARED, text)).held());
});
