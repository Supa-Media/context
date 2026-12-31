// The CSV files an app declares (`packages/sdk/sheets.js`), tried with a made-up app. Fake values only.
import test from "node:test";
import assert from "node:assert/strict";
import { defineApp } from "../packages/sdk/app.js";
import { installationRecord } from "../packages/sdk/installation.js";
import { INDEXED_ROWS, isDeclaredFile, readDeclared, rowChanges, sheetSaveProblem as problemOf, withRowIds } from "../packages/sdk/sheets.js";

const PLANTS = {
  id: "beds", version: 1, file: "beds.csv", key: "id",
  columns: [
    { name: "id", type: "text", required: true },
    { name: "plant", type: "text", required: true },
    { name: "state", type: "text", values: ["sown", "grown", "gone"], reasons: true, lookup: true },
    { name: "sown_on", type: "date" },
    { name: "count", type: "number" },
  ],
};
const sheetSaveProblem = (...save) => problemOf(...save, "Garden");
/**
 * Processor time since the call, not time on the clock: a busy runner made a clock's second fail work of 0.15 s
 * (2026-12-31). Text these cases guard against costs minutes when it is read badly, so two seconds tells them apart.
 */
const QUICK_MS = 2_000;
const cpu = () => {
  const from = process.cpuUsage();
  return () => {
    const { user, system } = process.cpuUsage(from);
    return (user + system) / 1_000;
  };
};
const HEAD = "id,plant,state,sown on:date,count,my notes\n";
const GOOD = `${HEAD}a,Leek,sown,2026-03-01,4,by the wall\nb,Kale,Grown,,,\n`;

test("a file is the app's by its name, in a folder or beside one note", () => {
  assert.deepEqual(["x/beds.csv", "beds.csv", "x/plot.beds.csv", "x/mybeds.csv", "x/beds.csv.md", null].map((path) => isDeclaredFile(PLANTS, path)), [true, true, true, false, false, false]);
});

test("rows are read by the app's columns, and a person's own column is left alone", () => {
  const { rows, bad, missing, whole } = readDeclared(PLANTS, GOOD);
  assert.deepEqual([bad, missing, whole], [[], [], true]);
  assert.deepEqual(rows.map((row) => ({ ...row, values: { ...row.values } })), [
    { id: "a", line: 1, values: { id: "a", plant: "Leek", state: "sown", sown_on: "2026-03-01", count: "4" } },
    { id: "b", line: 2, values: { id: "b", plant: "Kale", state: "grown", sown_on: "", count: "" } },
  ]);
  assert.equal(sheetSaveProblem(PLANTS, null, GOOD), null);
});

test("a value the app can't use is refused in plain words, and its row left out", () => {
  const save = (line) => sheetSaveProblem(PLANTS, GOOD, `${GOOD}${line}\n`);
  assert.equal(save("c,Pea,growin,,,"), "row 3, state: \"growin\" isn't one of sown, grown, gone");
  assert.match(save("c,Pea,sown,March,,"), /row 3, sown_on: "March" is not a date/);
  assert.match(save("c,Pea,sown,,lots,"), /row 3, count: "lots" is not a number/);
  assert.equal(save("c,,sown,,,"), "row 3: plant is empty");
  assert.equal(save("a,Pea,sown,,,"), 'row 3: another row already has the id "a"');
  assert.deepEqual(readDeclared(PLANTS, `${GOOD}c,Pea,growin,,,\n`).rows.map((row) => row.id), ["a", "b"]);
});

test("a mistake already there never stops another edit, wherever its row moves to", () => {
  const old = `${HEAD}c,Pea,growin,,,\na,Leek,sown,,,\n`;
  assert.equal(sheetSaveProblem(PLANTS, old, `${HEAD}a,Leek,grown,,,\nc,Pea,growin,,,\n`), null);
  assert.match(sheetSaveProblem(PLANTS, old, `${old}d,Bean,growin,,,\n`), /^row 3, state/);
  assert.match(sheetSaveProblem(PLANTS, old, old.replace("growin", "groan")), /^row 1, state: "groan"/);
});

test("the app's columns stay, unless the file never had them", () => {
  assert.equal(sheetSaveProblem(PLANTS, GOOD, GOOD.replace("plant", "veg")), "the plant column is used by Garden, so it can't be renamed or removed");
  assert.equal(sheetSaveProblem(PLANTS, "id,veg\na,Leek\n", "id,veg\na,Pea\n"), null);
  assert.equal(sheetSaveProblem(PLANTS, GOOD, GOOD.replace("my notes", "our notes")), null);
});

test("a torn file is refused, and one too large is let through unread", () => {
  assert.match(sheetSaveProblem(PLANTS, GOOD, `${GOOD}c,Pea,sown,,,,extra\n`), /7 cells/);
  assert.match(sheetSaveProblem(PLANTS, GOOD, `${GOOD}c,"Pea`), /never closed/);
  const large = HEAD + Array.from({ length: INDEXED_ROWS + 1 }, (_, i) => `r${i},Leek,nonsense,,,\n`).join("");
  assert.equal(sheetSaveProblem(PLANTS, GOOD, large), null);
  assert.deepEqual(readDeclared(PLANTS, large), { rows: [], bad: [], missing: [], whole: false });
});

test("a save says which rows came, changed and went, and sorting them says nothing", () => {
  const rows = (text) => readDeclared(PLANTS, HEAD + text).rows;
  const was = rows("a,Leek,sown,,,\nb,Kale,sown,,,\nc,Pea,sown,,,\n");
  const now = rows("c,Pea,grown,,,\na,Leek,sown,,,moved\nd,Bean,sown,,,\n");
  const { added, changed, removed } = rowChanges(was, now);
  assert.deepEqual([added.map((row) => row.id), changed.map(({ before, after }) => [before.values.state, after.values.state]), removed.map((row) => row.id)], [["d"], [["sown", "grown"]], ["b"]]);
  assert.deepEqual(rowChanges(was, [...was].reverse()), { added: [], changed: [], removed: [] });
});

test("a value may carry its reason where the app says so", () => {
  assert.equal(sheetSaveProblem(PLANTS, null, `${HEAD}a,Leek,Gone (slugs),,,\n`), null);
  assert.match(sheetSaveProblem(PLANTS, null, `${HEAD}a,Leek (big),went (slugs),,,\n`), /"went \(slugs\)" isn't one of/);
});

test("a row without an ID gets one nothing else has, and nothing else in the file moves", () => {
  const made = ["a", "n1", "n2"];
  const filled = withRowIds(PLANTS, null, `${HEAD}a,Leek,sown,,,\n,Pea,,,,\n,,,,,\n,"Bean, broad",,,,mine\n`, () => made.shift());
  assert.deepEqual(readDeclared(PLANTS, filled).rows.map((row) => [row.id, row.values.plant]), [["a", "Leek"], ["n1", "Pea"], ["n2", "Bean, broad"]]);
  assert.match(filled, /n2,"Bean, broad",,,,mine/);
  assert.equal(withRowIds(PLANTS, null, GOOD), GOOD);
  assert.equal(withRowIds(PLANTS, null, "plant\nLeek\n"), "plant\nLeek\n");
  const torn = `${HEAD},Pea,,,,,,extra\n`;
  assert.equal(withRowIds(PLANTS, null, torn), torn);
});

const garden = (sheets, more = {}) => defineApp({ id: "garden", name: "Garden", version: "0.1.0", schemaVersion: 1, permissions: ["notes.read"], indexes: [], actions: [], views: [], sheets, ...more });

test("a manifest declares its sheets, and a declaration that can't hold is refused", () => {
  const app = garden([PLANTS]);
  assert.ok(Object.isFrozen(app.sheets[0].columns[2].values));
  const change = (over) => () => garden([{ ...PLANTS, ...over }]);
  const column = (over) => change({ columns: [...PLANTS.columns, { name: "extra", type: "text", ...over }] });
  assert.ok(column({})());
  for (const refused of [
    change({ file: "../beds.csv" }), change({ file: "beds.md" }), change({ key: "plant2" }), change({ key: "count" }), change({ version: 0 }),
    column({ name: "id" }), column({ name: "my extra" }), column({ name: "constructor" }), column({ type: "comments" }), column({ required: false }),
    column({ values: ["Sown"] }), column({ values: [] }), column({ values: ["gone (x)"] }), column({ type: "number", values: ["1"] }), column({ reasons: true }), column({ other: 1 }),
    change({ columns: PLANTS.columns.concat([1, 2, 3, 4].map((n) => ({ name: `l${n}`, type: "text", lookup: true }))) }),
    () => garden([PLANTS, { ...PLANTS, id: "other" }]), () => garden([PLANTS], { permissions: [] }),
    () => garden([PLANTS], { indexes: [{ id: "beds", version: 1, fields: ["status"] }] }),
  ]) assert.throws(refused, /Invalid app manifest/);
});

test("a sheet's version moves only with a step, as an index's does", () => {
  const first = garden([PLANTS]);
  const saved = installationRecord(first);
  assert.deepEqual(saved.indexes, { beds: 1 });
  const next = [{ ...PLANTS, version: 2 }];
  assert.throws(() => installationRecord(garden(next, { version: "0.2.0" }), saved), /without a migration/);
  const stepped = garden(next, { version: "0.2.0", schemaVersion: 2, migrations: [{ from: 1, to: 2, indexes: [{ id: "beds", from: 1, to: 2 }] }] });
  assert.deepEqual(installationRecord(stepped, saved).indexes, { beds: 2 });
});

test("a person filling in a row is not stopped by the cells still empty, only by a wrong one", () => {
  const typed = (line) => problemOf(PLANTS, GOOD, `${GOOD}${line}\n`, "Garden", { typing: true });
  assert.equal(typed(",Pea,,,,"), null);
  assert.equal(typed("c,,,,,"), null);
  assert.equal(typed(",,growin,,,"), "row 3, state: \"growin\" isn't one of sown, grown, gone");
  assert.deepEqual(readDeclared(PLANTS, `${GOOD},Pea,,,,\n`).bad, [{ line: 3, id: "", why: "row 3: id is empty", empty: true }]);
});

test("an app's column can't be lost whether or not it is required, nor stand twice", () => {
  assert.match(sheetSaveProblem(PLANTS, GOOD, GOOD.replace("state", "status")), /^the state column is used by Garden/);
  assert.match(sheetSaveProblem(PLANTS, GOOD, "id,plant\na,Leek\n"), /^the state and sown_on and count columns are used/);
  const twice = "id,plant,sown-on,sown on:date\na,Leek,mine,2026-03-01\n";
  assert.match(sheetSaveProblem(PLANTS, "id,plant,sown on:date\na,Leek,2026-03-01\n", twice), /^line 1: "sown-on" and "sown on" are both the sown_on column/);
  assert.deepEqual(readDeclared(PLANTS, twice).rows, []);
});

test("a column marked removable may go, as a file moves between shapes, and a required one can't be marked", () => {
  const loose = { ...PLANTS, columns: PLANTS.columns.map((column) => (column.name === "count" ? { ...column, removable: true } : column)) };
  const without = "id,plant,state,sown on:date\na,Leek,sown,2026-03-01\n";
  assert.equal(sheetSaveProblem(loose, GOOD, without), null);
  assert.match(sheetSaveProblem(PLANTS, GOOD, without), /count/);
  garden([loose]);
  assert.throws(() => garden([{ ...PLANTS, columns: PLANTS.columns.map((column) => ({ ...column, removable: true })) }]), /Invalid app manifest sheet column removable/);
});

test("a row that had no ID before is never given one: it was no row to the app", () => {
  const before = `${HEAD}a,Leek,sown,,,\n,Spring beds,,,,\nb,Kale,sown,,,\n`;
  const give = (after) => withRowIds(PLANTS, before, after, () => "n1");
  const edited = before.replace("Kale,sown", "Kale,grown");
  assert.equal(give(edited), edited);
  assert.equal(sheetSaveProblem(PLANTS, before, edited), null);
  // A new row beside it still gets its own, wherever the old one stands now and however many commas end it.
  assert.equal(give(`${HEAD},Pea,,,,\na,Leek,sown,,,\nb,Kale,sown,,,\n,Spring beds\n`), `${HEAD}n1,Pea,,,,\na,Leek,sown,,,\nb,Kale,sown,,,\n,Spring beds\n`);
  assert.match(give(`${before},Spring beds,,,,\n`), /\n,Spring beds[^]*\nn1,Spring beds/);
  const wide = `id,plant\n,${",".repeat(40_000)}x\n`;
  const spent = cpu();
  withRowIds(PLANTS, wide, wide);
  assert.ok(spent() < QUICK_MS, "a wide row costs no more than its width");
  const renamed = before.replace("Spring beds", "Summer beds");
  assert.equal(give(renamed), renamed);
  assert.equal(sheetSaveProblem(PLANTS, before, renamed), null);
});

test("a column may keep a part of its cell: the number after a word, or what stands before the mark that ends it", () => {
  const noted = (keeps, more = {}) => ({ ...PLANTS, columns: [...PLANTS.columns, { name: "tag", type: "text", keeps, ...more }] });
  const read = (keeps, value) => readDeclared(noted(keeps), `id,plant,tag\na,Leek,"${value}"\n`).rows[0].values.tag;
  const lost = { numberAfter: "lost" };
  assert.deepEqual(["key abc · lost 12", "lost 3", "almost 4", "lost some, lost 5", "lost 7th", "lost 0", "lost 12345", "key abc", ""].map((value) => read(lost, value)), ["12", "3", "", "5", "", "0", "", "", ""]);
  const before = { before: ["[seen: key", "[seen: no"] };
  assert.deepEqual(["Grew well [seen: key abc]", "[seen: key abc]", "Grew [seen: key] well", "Grew well", "Grew [seen: twice]"].map((value) => read(before, value)), ["Grew well", "", "Grew [seen: key] well", "Grew well", "Grew [seen: twice]"]);
  // The save is checked on the whole cell, and lands as it is.
  assert.equal(sheetSaveProblem(noted(lost), null, "id,plant,state,sown_on,count,tag\na,Leek,sown,,,key abc\n"), null);
  const spent = cpu();
  for (const keeps of [lost, before]) read(keeps, "lost [seen: key ".repeat(40_000) + "]");
  assert.ok(spent() < QUICK_MS);
  garden([noted(lost)]);
  for (const refused of [{}, { numberAfter: "" }, { numberAfter: "a", before: ["b"] }, { before: [] }, { before: "b" }, { after: "a" }, null, "lost"]) assert.throws(() => garden([noted(refused)]), /Invalid app manifest/);
  for (const more of [{ lookup: true }, { type: "number" }, { values: ["a"] }, { required: true }]) assert.throws(() => garden([noted(lost, more)]), /Invalid app manifest/);
});

test("an old mistake stops nothing, whatever else was wrong with its row or its file", () => {
  // Its row gets the ID it lacked, by a tool changing another row.
  const nameless = `${HEAD},Leek,eaten,,,\nb,Kale,sown,,,\n`;
  assert.equal(sheetSaveProblem(PLANTS, nameless, withRowIds(PLANTS, nameless, nameless.replace("Kale,sown", "Kale,grown"))), null);
  // One of two mistakes in a row is fixed; a second one made there is still refused.
  const both = `${HEAD}a,Leek,eaten,,lots,\n`;
  assert.equal(sheetSaveProblem(PLANTS, both, both.replace("eaten", "sown")), null);
  assert.equal(sheetSaveProblem(PLANTS, `${HEAD}a,Leek,eaten,,,\n`, both), 'row 1, count: "lots" is not a number');
  // A file nothing could be told from is mended.
  const torn = `${HEAD}a,Leek,eaten,,,\nb,Kale,sown,,,,extra\n`;
  assert.equal(sheetSaveProblem(PLANTS, torn, torn.replace(",extra", "")), null);
  assert.equal(sheetSaveProblem(PLANTS, torn, torn.replace("Kale", "Pea")), null);
  assert.match(sheetSaveProblem(PLANTS, torn, `${torn}c,Pea,sown,,,,extra\n`), /7 cells/);
  const large = HEAD + Array.from({ length: INDEXED_ROWS + 1 }, (_, i) => `r${i},Leek,nonsense,,,\n`).join("");
  assert.equal(sheetSaveProblem(PLANTS, large, large.replace("r0,Leek,nonsense,,,\n", "")), null);
});

test("IDs are given beside a short row, and never at the cost of anything else in the file", () => {
  assert.match(withRowIds(PLANTS, null, `${HEAD}a,Leek\n,Pea,,,,\n`, () => "n1"), /\nn1,Pea/);
  for (const kept of ["id,plant,due:date:text\n,Leek,\n", "id,plant,__proto__\n,Leek,mine\n"]) {
    const filled = withRowIds(PLANTS, null, kept, () => "n1");
    assert.ok(filled === kept || filled === kept.replace("\n,", "\nn1,"), filled);
  }
});

test("an empty column added to a file is no change to its rows", () => {
  const rows = (text) => readDeclared(PLANTS, text).rows;
  assert.deepEqual(rowChanges(rows("id,plant\na,Leek\n"), rows("id,plant,state\na,Leek,\n")), { added: [], changed: [], removed: [] });
});

test("closing a quote, trimming a long row and widening a file are never stopped by what was wrong before", () => {
  const open = `${HEAD}a,"Leek,sown,,,\nb,Kale,eaten,,,\n`;
  assert.equal(sheetSaveProblem(PLANTS, open, open.replace('"', "")), null);
  assert.equal(sheetSaveProblem(PLANTS, "id,plant\n1,Leek,,,x\n", "id,plant\n1,Leek,,x\n"), null);
  assert.equal(sheetSaveProblem(PLANTS, "id,plant\n1,Leek,,x\n", "id,plant,mine\n1,Leek,,x\n"), null);
  assert.match(sheetSaveProblem(PLANTS, "id,plant\n1,Leek,,x\n", "id,plant\n1,Leek,,x\n2,Pea,,x\n"), /cells/);
});

test("a header's own spelling doesn't cost a new row its ID, and is kept", () => {
  const give = (text) => withRowIds(PLANTS, null, text, () => "n1");
  assert.equal(give("id,plant,\na,Leek,\n,Pea,\n"), "id,plant,\na,Leek,\nn1,Pea,\n");
  assert.equal(give('plant,sown on:Date,ID\n"Pea, sweet"\n'), 'plant,sown on:Date,ID\n"Pea, sweet",,n1\n');
});

test("a cell made to be slow is read as quickly as any other", () => {
  for (const cell of [`a${" (".repeat(200_000)}`, `a${" ".repeat(400_000)}b`, `a${" (".repeat(200_000)})`]) {
    const spent = cpu();
    assert.match(readDeclared(PLANTS, `${HEAD}a,Leek,"${cell}",,,\n`).bad[0]?.why ?? "", /isn't one of/);
    assert.ok(spent() < QUICK_MS);
  }
});

test("a small file with a very wide header is left unread, like any too large, and never fills the memory", () => {
  const wide = `id,plant${",".repeat(20_000)}\n${"1,a\n".repeat(2_000)}`;
  const spent = cpu();
  assert.equal(readDeclared(PLANTS, wide).whole, false);
  assert.equal(withRowIds(PLANTS, null, wide), wide);
  assert.deepEqual([sheetSaveProblem(PLANTS, GOOD, wide), sheetSaveProblem(PLANTS, wide, GOOD)], [null, null]);
  assert.ok(spent() < QUICK_MS);
  assert.equal(readDeclared(PLANTS, `id,plant${",".repeat(40)}\n${"1,a\n".repeat(2_000)}`).whole, true);
});

test("a file too large in bytes, lines or cells is left alone before anything is made of it", () => {
  for (const large of ["\n".repeat(1_000_000), "x\n".repeat(500_000), `id,plant\n${'"\n"\n'.repeat(200_000)}`, `${HEAD}a,"${"words, and more\n".repeat(200_000)}",,,,\n`]) {
    const spent = cpu();
    assert.equal(readDeclared(PLANTS, large).whole, false);
    assert.equal(withRowIds(PLANTS, null, large), large);
    assert.deepEqual([sheetSaveProblem(PLANTS, large, GOOD), sheetSaveProblem(PLANTS, GOOD, large)], [null, null]);
    assert.ok(spent() < QUICK_MS);
  }
});

test("a person may start the file from the app's own new sheet, and a tool is told the columns it needs", () => {
  assert.equal(sheetSaveProblem(PLANTS, null, "name,notes\n", "Garden", { typing: true }), null);
  assert.equal(sheetSaveProblem(PLANTS, "name,notes\n", "id,plant,notes\n", "Garden", { typing: true }), null);
  assert.equal(sheetSaveProblem(PLANTS, null, "name,notes\n", "Garden"), "Garden uses beds.csv, which needs the id and plant columns");
});

test("a refusal is short however long the names in the file, and filling IDs keeps the file's line ends", () => {
  const name = "n".repeat(100_000);
  assert.ok(sheetSaveProblem(PLANTS, GOOD, `id,plant,state,sown_on,count,${name},${name}\n`).length < 300);
  assert.equal(withRowIds(PLANTS, null, "\uFEFFid,plant\r\n,Leek\r\n", () => "n1"), "\uFEFFid,plant\r\nn1,Leek\r\n");
});
