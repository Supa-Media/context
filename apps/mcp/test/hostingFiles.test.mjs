// Pictures, PDFs, sheets and other files of a workspace that moves between Context Cloud and its owner's Mac
// (`src/http/movingFiles.js`, `src/workspaceStore/hostingFiles.js`): the real object, the real route, a bucket in memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PIECE } from "../src/http/movingFiles.js";
import { digestOf } from "../src/workspaceStore/hostingMove.js";
import { APPROVAL, etag, moving, NEW, OTHER, SERVER, sha256, TOKEN } from "./hostingMove.helpers.mjs";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 254, 10]);
const SHEET = Buffer.from("name,sum\nÅsa,3\n");
const big = (length) => Buffer.from({ length }, (_, n) => (n * 31 + (n >> 13)) % 256);
const IMAGES = ".context/assets/images/";
const files = { files: true };

async function withFiles(extra = {}) {
  const m = await moving();
  Object.assign(m.plane, extra);
  const pic = await m.file("projects/pic.png", PNG);
  const sheet = await m.file("projects/plans/sums.csv", SHEET);
  await m.picture("paste-1.png", PNG);
  await m.picture("file-2.pdf", big(3000));
  return { ...m, pic, sheet, fetchAll: async (which) => {
    const parts = [];
    let answer;
    do {
      answer = await m.step({ action: "file", ...which, at: parts.reduce((sum, part) => sum + part.length, 0) });
      assert.equal(answer.ok, true, JSON.stringify(answer));
      parts.push(Buffer.from(answer.data, "base64"));
    } while (parts.reduce((sum, part) => sum + part.length, 0) < answer.size);
    const whole = Buffer.concat(parts);
    assert.equal(sha256(whole), answer.hash);
    return whole;
  } };
}

const toMac = async (m) => {
  const items = await m.listed(files);
  await m.step({ action: "hold", token: TOKEN });
  await m.approve("mac");
  const done = await m.commit(items, files);
  assert.equal(done.ok, true, JSON.stringify(done));
  return items;
};

for (const sealed of [false, true]) {
  test(`every file is counted, listed and read to the byte${sealed ? ", in a sealed bucket too" : ""}`, async () => {
    const m = await withFiles({ sealed });
    const plan = await m.step({ action: "survey", to: "mac", ...files });
    assert.deepEqual([plan.ok, plan.notes, plan.files, plan.blocked], [true, 3, 4, undefined]);
    assert.ok(plan.bytes >= 3000 + 15);
    const items = await m.listed(files);
    const of = (path) => items.find((item) => item.path === path);
    assert.deepEqual(items.filter((item) => item.kind === "file").map(({ id, path, team }) => [id, path, team]), [[m.pic.id, "projects/pic.png", true], [m.sheet.id, "projects/plans/sums.csv", true]]);
    assert.deepEqual(items.filter((item) => item.kind === "attachment").map(({ id, path, team }) => [id, path, team]), [["file-2.pdf", `${IMAGES}file-2.pdf`, false], ["paste-1.png", `${IMAGES}paste-1.png`, false]]);
    // The bytes' own version, never what an older save left on the row.
    assert.equal(of("projects/pic.png").etag, m.pic.etag);
    assert.deepEqual(await m.fetchAll({ id: m.pic.id, etag: m.pic.etag }), PNG);
    assert.deepEqual(await m.fetchAll({ attachment: "file-2.pdf", etag: of(`${IMAGES}file-2.pdf`).etag }), big(3000));
    if (sealed) assert.ok(![...m.bucket.kept.values()].some(({ bytes }) => bytes.includes(PNG)));
  });
}

test("a file bigger than one piece is read in pieces, and one that changed meanwhile says so", async () => {
  const m = await moving({});
  const whole = big(PIECE + 1234);
  const { id, etag: at1 } = await m.file("film.mov", whole);
  const first = await m.step({ action: "file", id, etag: at1, at: 0 });
  assert.equal(Buffer.from(first.data, "base64").length, PIECE);
  const rest = await m.step({ action: "file", id, etag: at1, at: PIECE });
  assert.equal(rest.hash, sha256(whole));
  assert.deepEqual(Buffer.concat([first, rest].map(({ data }) => Buffer.from(data, "base64"))), whole);
  await m.file("film2.mov", PNG, id).catch(() => {});
  await (await m.cloudStore()).put(`files/${id}.mov`, PNG, { contentType: "application/octet-stream" });
  assert.equal((await m.step({ action: "file", id, etag: at1, at: PIECE })).code, "CHANGED");
});

test("an older Mac app is told how many files there are, pictures in notes too, and cannot go ahead", async () => {
  const m = await withFiles();
  const plan = await m.step({ action: "survey", to: "mac" });
  assert.equal(plan.blocked, "This computer can't keep pictures, PDFs, sheets or other files yet, and this workspace has 4. It can move once they are somewhere else.");
  const items = await m.listed();
  assert.ok(items.every((item) => item.kind === "note" || item.kind === "folder"));
  await m.step({ action: "hold", token: TOKEN });
  await m.approve("mac");
  assert.equal((await m.commit(items)).code, "CHANGED");
  assert.equal(m.plane.local, null);
});

test("a file that is missing, too big or oddly named stops the move with its reason", async () => {
  for (const [spoil, words] of [
    [(m) => m.bucket.kept.delete(m.pic.key), /1 note or file could not be read/],
    [(m) => m.file("huge.mov", Buffer.alloc(25 * 1024 * 1024 + 5000)), /1 file is over 25 MB, the most a computer keeps.*huge\.mov/],
    [(m) => m.picture("odd name.png", PNG), /1 name has characters or spaces/],
    [(m) => (m.plane.noStorage = true), /can't be opened right now/],
  ]) {
    const m = await withFiles();
    await spoil(m);
    assert.match((await m.step({ action: "survey", to: "mac", ...files })).blocked, words);
  }
});

test("nobody reads a file they could not open, a note is no file, and no name leads out of the attachments", async () => {
  const m = await withFiles();
  const note = m.idAt("projects/a.md");
  assert.equal((await m.step({ action: "file", id: note, etag: "x", at: 0 })).code, "NOT_FOUND");
  assert.equal((await m.step({ action: "file", id: NEW(5), etag: "x", at: 0 })).code, "NOT_FOUND");
  for (const attachment of ["../../secret", "a/b.png", "..", ".hidden", ""]) {
    assert.equal((await m.step({ action: "file", attachment, etag: "x", at: 0 })).code, "BAD_CALL");
    assert.equal((await m.step({ action: "send", serverId: SERVER, attachment, hash: sha256(PNG), size: PNG.length, at: 0, data: PNG.toString("base64") })).code, "BAD_CALL");
  }
  for (const grant of [{ clientDesktopShell: false }, { actorUserId: "editor" }]) {
    const answer = await m.step({ action: "file", id: m.pic.id, etag: m.pic.etag, at: 0 }, grant);
    assert.notEqual(answer.ok, true);
    assert.equal(answer.data, undefined);
  }
});

test("a file or a picture that lands after the copy stops the switch, and the cloud is let go", async () => {
  for (const land of [(m) => m.picture("late.png", PNG), async (m) => (await m.cloudStore()).put(m.pic.key, SHEET, { contentType: "application/octet-stream" })]) {
    const m = await withFiles();
    const items = await m.listed(files);
    await m.step({ action: "hold", token: TOKEN });
    await m.approve("mac");
    await land(m);
    assert.equal((await m.commit(items, files)).code, "CHANGED");
    assert.equal(m.plane.local, null);
  }
  // Landing between the last look and the closing of the cloud: looked at again once it is closed.
  const m = await withFiles();
  const items = await m.listed(files);
  await m.step({ action: "hold", token: TOKEN });
  await m.approve("mac");
  const { list } = m.bucket;
  let looks = 0;
  m.bucket.list = async (query) => {
    const page = await list(query);
    if (query.prefix === IMAGES && (looks += 1) === 1) await m.picture("just now.png".replace(" ", "-"), PNG);
    return page;
  };
  assert.equal((await m.commit(items, files)).code, "CHANGED");
  assert.equal(m.mark(), "cloud");
  assert.equal(m.plane.local, null);
});

test("coming back: files made, changed, moved and deleted on the computer land as the notes do", async () => {
  const m = await withFiles();
  const items = await toMac(m);
  const sent = (extra, bytes, at = 0, part = bytes) => m.step({ action: "send", serverId: SERVER, hash: sha256(bytes), size: bytes.length, at, data: part.toString("base64"), ...extra });
  const made = await sent({ id: NEW(1), path: "projects/new.pdf" }, big(500));
  assert.equal(made.ok, true, JSON.stringify(made));
  const shared = await sent({ id: NEW(2), path: "projects/shared.pdf", placed: true }, big(400));
  const changed = await sent({ id: m.sheet.id }, Buffer.from("name,sum\n"));
  const pasted = await sent({ attachment: "paste-9.png" }, PNG);
  assert.deepEqual((await m.apply([{ op: "move", id: m.pic.id, path: "projects/plans/pic.png" }])).results, [{ ok: true }]);
  const local = items.filter((item) => item.kind !== "folder").map((item) =>
    item.id === m.pic.id ? { ...item, path: "projects/plans/pic.png" } : item.id === m.sheet.id ? { ...item, etag: changed.etag } : item);
  local.push({ id: NEW(1), path: "projects/new.pdf", kind: "file", etag: made.etag }, { id: NEW(2), path: "projects/shared.pdf", kind: "file", etag: shared.etag });
  await m.approve("cloud");
  // One picture the cloud was never told of: the copies are not the same, so nothing switches.
  assert.equal((await m.back([...local, { id: "paste-9.png", path: `${IMAGES}paste-9.png`, kind: "attachment", etag: "0".repeat(32) }], files)).code, "CHANGED");
  local.push({ id: "paste-9.png", path: `${IMAGES}paste-9.png`, kind: "attachment", etag: pasted.etag });
  const done = await m.back(local, files);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(m.mark(), "cloud");
  assert.deepEqual(m.bucket.kept.get(`files/${NEW(1)}.pdf`).bytes, big(500));
  assert.equal(m.pathOf(NEW(1)), "projects/new.pdf");
  // Made on the Mac under a folder the team opens: still its owner's alone, as a note is.
  const again = await m.listed(files);
  assert.equal(again.find((item) => item.id === NEW(1)).team, false);
  assert.equal(again.find((item) => item.id === NEW(2)).team, true, "whoever reads the folder read it on the computer");
  assert.equal(again.find((item) => item.id === m.sheet.id).team, true);
  assert.equal([...m.bucket.kept.keys()].some((key) => key.startsWith(".context/moves/")), false);
});

test("a return asked again without its files is never told no: the switch may be made already", async () => {
  const m = await withFiles();
  const local = (await toMac(m)).filter((item) => item.kind !== "folder");
  await m.approve("cloud");
  // The first time, nothing was asked of the control plane yet, so the Mac can go on.
  m.plane.noStorage = true;
  assert.equal((await m.back(local, { ...files, first: true })).code, "NO_STORAGE");
  m.plane.noStorage = false;
  m.plane.answers = "lost after";
  assert.equal((await m.back(local, { ...files, first: true })).status, 503);
  assert.equal(m.plane.local, null);
  m.plane.answers = "yes";
  m.plane.noStorage = true;
  const unsure = await m.back(local, files);
  assert.equal(unsure.status, 503);
  assert.equal(unsure.code, undefined);
  m.plane.noStorage = false;
  assert.equal((await m.back(local, files)).ok, true);
  assert.equal(m.mark(), "cloud");
});

test("a big file sent in pieces carries on where it stopped, and one that comes broken is kept nowhere", async () => {
  const m = await moving({ "a.md": "x" });
  await toMac(m);
  const whole = big(PIECE * 2 + 77);
  const send = (at, part, extra = {}) => m.step({ action: "send", serverId: SERVER, id: NEW(3), path: "film.mov", hash: sha256(whole), size: whole.length, at, data: part.toString("base64"), ...extra });
  const none = Buffer.alloc(0);
  assert.equal((await send(0, none)).have, 0);
  assert.equal((await send(0, whole.subarray(0, PIECE))).have, PIECE);
  // The Mac slept here. Asked again, it hears how far it got.
  assert.equal((await send(0, none)).have, PIECE);
  assert.equal((await send(5, whole.subarray(5, 9))).code, "BAD_CALL");
  assert.equal(m.pathOf(NEW(3)), null);
  assert.equal((await send(PIECE, whole.subarray(PIECE, PIECE * 2))).have, PIECE * 2);
  // One wrong byte in the last piece: refused, nothing filed, and the pieces are gone.
  const bent = Buffer.from(whole.subarray(PIECE * 2));
  bent[3] ^= 1;
  assert.equal((await send(PIECE * 2, bent)).code, "DAMAGED");
  assert.equal(m.pathOf(NEW(3)), null);
  assert.equal(m.bucket.kept.size, 0);
  for (let at = 0; at < whole.length; at += PIECE) assert.equal((await send(at, whole.subarray(at, at + PIECE))).ok, true);
  assert.equal(sha256(m.bucket.kept.get(`files/${NEW(3)}.mov`).bytes), sha256(whole));
  assert.deepEqual([...m.bucket.kept.keys()], [`files/${NEW(3)}.mov`]);
  // A lost answer sends it again: the same file, once.
  assert.equal((await send(0, PNG, { hash: sha256(PNG), size: PNG.length })).ok, true);
  assert.equal(m.pathOf(NEW(3)), "film.mov");
});

test("only the computer that holds the notes sends files, and only while it does", async () => {
  const m = await withFiles();
  const send = (extra = {}) => m.step({ action: "send", serverId: SERVER, id: m.pic.id, hash: sha256(SHEET), size: SHEET.length, at: 0, data: SHEET.toString("base64"), ...extra });
  assert.equal((await send()).code, "ANOTHER_MAC"); // In the cloud, nobody's.
  await toMac(m);
  assert.equal((await send({ serverId: OTHER })).code, "NO_STORAGE");
  assert.deepEqual(m.bucket.kept.get(m.pic.key).bytes, PNG);
  assert.equal((await send({ id: m.idAt("projects/a.md") })).code, "BAD_CALL"); // A note is never overwritten by bytes.
  assert.equal((await send({ id: NEW(8), path: "projects/a.png/x" })).ok, true);
  assert.equal((await send({ id: NEW(9), path: ".context/x.png" })).code, "BAD_CALL");
  assert.equal((await send({ id: NEW(9), path: "projects/note.md" })).code, "BAD_CALL");
  assert.equal((await send({ id: NEW(9), path: "projects/pic.png" })).code, "TAKEN");
  assert.equal(await (await m.cloudStore()).get(`files/${NEW(9)}.png`), null);
});

test("the digest covers files as it covers notes", () => {
  const item = { id: NEW(1), path: "a.png", kind: "file", etag: etag("1"), team: true };
  for (const change of [{ id: NEW(2) }, { path: "b.png" }, { kind: "attachment" }, { etag: etag("2") }, { team: false }]) assert.notEqual(digestOf([item]), digestOf([{ ...item, ...change }]));
  assert.equal(APPROVAL.length, 64);
});

for (const sealed of [false, true]) {
  test(`what the computer brings back is in the bucket's copy too${sealed ? ", sealed" : ""}, and a bucket that fails stops nothing`, async () => {
    const m = await withFiles({ sealed });
    const items = await toMac(m);
    const note = items.find((item) => item.path === "projects/a.md");
    const copy = async (id) => { const kept = await (await m.cloudStore()).get(`notes/${id}.md`); return kept && Buffer.from(await kept.arrayBuffer()).toString(); };
    const ops = [{ op: "text", id: note.id, expected: note.etag, text: "# Written on the computer\n" }, { op: "create", id: NEW(7), path: "projects/made.md", text: "made\n" }];
    const answer = await m.apply(ops);
    assert.deepEqual(answer, { status: 200, ok: true, results: [{ ok: true }, { ok: true }] });
    assert.equal(await copy(note.id), "# Written on the computer\n");
    assert.equal(await copy(NEW(7)), "made\n");
    m.plane.noStorage = true;
    assert.deepEqual((await m.apply([{ op: "create", id: NEW(8), path: "projects/later.md", text: "x" }])).results, [{ ok: true }]);
  });
}
