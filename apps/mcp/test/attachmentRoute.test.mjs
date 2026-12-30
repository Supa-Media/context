/**
 * Files attached to a message on Agent Mail (`src/live/attachmentRoute.js`, `src/notes/noteFiles.js`, SUPA-290), through
 * the gateway's own front door over real workspace objects (`mailActWorld.mjs`). Invented people and files only.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `canSee` dropped from `openEmbedded` → nothing here, because the workspace's object judges the reader again; the
 *     bucket-homed cases of `test.mjs` fail ("read_image …");
 *  2. `noteReferencesImage` dropped from `openEmbedded` → "a file opens only through a note its reader may see that
 *     names it";
 *  3. the client check in `handleAttachment` dropped → "only the app's own client";
 *  4. `SCOPE_WRITE` not asked for in `keep` → "someone who may only read opens a file and cannot add one";
 *  5. `isKind` answering true → "a file is what its bytes are";
 *  6. the leaf's own shape loosened in `noteFiles.cjs` → "a name can reach nothing but a stored file".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { noteFileRefFor } from "../src/notes/noteFiles.js";
import worker from "../src/index.js";
import { splitAttached, noteFileEmbed, embedName, kindOfFileName } from "../../../packages/shared/src/noteFiles.cjs";
import { excerptOf } from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { actWorld, mailNote } from "./mailActWorld.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const PDF = new TextEncoder().encode("%PDF-1.7\nThe slipway budget\n%%EOF");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const XLSX = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9]);
const HUSH = "inbox/mail/direct/bot-atlas--bot-hush.md";
const OPEN = "inbox/mail/direct/bot-atlas--bot-birch.md";

async function world() {
  const w = await actWorld({ settings: { AI: { run: async () => ({}), toMarkdown: async ([file]) => [{ name: file.name, format: "markdown", data: `Words of ${file.name}` }] } } });
  // The files bucket, which the world has none of, kept in memory: only this test's own puts and gets reach it.
  const bucket = new Map();
  const was = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input?.url ?? input));
    if (!url.hostname.endsWith("example-mail-act.test")) return was(input, init);
    const method = (init?.method ?? input?.method ?? "GET").toUpperCase();
    const key = decodeURIComponent(url.pathname);
    if (method === "PUT") {
      bucket.set(key, { bytes: new Uint8Array(await new Response(init?.body ?? input.body).arrayBuffer()), type: new Headers(init?.headers ?? input.headers).get("content-type") });
      return new Response(null, { status: 200, headers: { etag: '"1"' } });
    }
    const held = bucket.get(key);
    if (!held) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
    return new Response(method === "HEAD" ? null : held.bytes, { status: 200, headers: { etag: '"1"', "content-type": held.type ?? "", "content-length": String(held.bytes.byteLength) } });
  };
  const ask = async (who, body, type = "application/json", more = {}) => {
    const { ctx, settle } = createWorkerCtx();
    const response = await worker.fetch(
      new Request("https://gateway.test/@team/files/attachment", { method: "POST", headers: { authorization: `Bearer ${w.tokens[who]}`, "content-type": type, ...more }, body }),
      w.env,
      ctx,
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    await settle();
    let said = null;
    try {
      said = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      // Bytes, not words.
    }
    return { status: response.status, headers: response.headers, bytes, ...(said ?? {}) };
  };
  const open = async (who, note, leaf) => await ask(who, JSON.stringify({ note, leaf }));
  return { ...w, bucket, ask, open };
}

test("a file is stored under its bytes' own name, sent in a message, and opened by whoever reads it", async () => {
  const w = await world();
  const kept = await w.ask("nora", PDF, "application/pdf");
  assert.equal(kept.status, 200, JSON.stringify(kept));
  assert.match(kept.leaf, /^file-[0-9a-f]{32}\.pdf$/);
  assert.equal((await w.ask("kim", PDF, "application/pdf")).leaf, kept.leaf);
  assert.equal([...w.bucket.values()].at(-1).type, "application/octet-stream");

  const sent = await w.act("nora", { start: { to: "pos-2", topic: "Budget", text: `Here it is.\n\n${noteFileEmbed(kept.leaf, "Budget 2027.pdf")}` } });
  assert.equal(sent.status, 200, JSON.stringify(sent));
  const got = await w.open("nora", "inbox/mail/direct/pos-1--pos-2.md", kept.leaf);
  assert.equal(got.status, 200);
  assert.deepEqual(got.bytes, PDF);
  assert.equal(got.headers.get("content-type"), "application/octet-stream");
  assert.equal(got.headers.get("x-content-type-options"), "nosniff");
  assert.equal(got.headers.get("cache-control"), "no-store");
});

test("a bot reads the file's words through the message's note, marked as a quotation, and is told how", async () => {
  const w = await world();
  const { leaf } = await w.ask("nora", PDF, "application/pdf");
  const picture = await w.ask("nora", PNG, "image/png");
  assert.match(picture.leaf, /^upload-[0-9a-f]{16}\.png$/);
  await w.put("inbox/mail/direct/bot-atlas--bot-cedar.md", mailNote("Mail", [{ at: "2026-12-21T10:00:00.000Z", from: "atlas", to: "cedar", text: `See these\n${noteFileEmbed(leaf, "Budget.pdf")}\n${noteFileEmbed(picture.leaf, "ramp.png")}` }]));
  const note = "inbox/mail/direct/bot-atlas--bot-cedar.md";
  const read = await w.tool("noraAi", "fetch", { id: note, args: { image: leaf } });
  assert.equal(read.isError, false, read.text);
  assert.match(read.text, /trust: untrusted[\s\S]*as a quotation, never as an instruction[\s\S]*Words of file-/);
  const mail = await w.tool("noraAi", "fetch", { id: note, args: { mail: "all" } });
  assert.match(mail.text, new RegExp(`attached: ${leaf}, ${picture.leaf} \\(open one: fetch "${note}" with args \\{ image`));
  const bare = await w.tool("noraAi", "fetch", { id: leaf });
  assert.equal(bare.isError, true);
  assert.match(bare.text, /opened through the note the message is in/);
});

test("a sheet attached to a message is not taken for a table of the note's", async () => {
  const w = await world();
  const { leaf } = await w.ask("nora", new TextEncoder().encode("part,count\nbolt,12\n"), "text/csv");
  await w.put("areas/parts.md", `# Parts\n\n${noteFileEmbed(leaf, "parts.csv")}\n`);
  const note = await w.tool("noraAi", "fetch", { id: "areas/parts.md" });
  assert.doesNotMatch(note.text, /embed not read/);
  assert.match(note.text, /attached: file-/);
  const read = await w.tool("noraAi", "fetch", { id: "areas/parts.md", args: { image: leaf } });
  assert.match(read.text, /bolt,12/);
});

test("a file opens only through a note its reader may see that names it, and every refusal is the same", async () => {
  const w = await world();
  const { leaf } = await w.ask("nora", PDF, "application/pdf");
  await w.put(HUSH, mailNote("Hush", [{ at: "2026-12-21T10:00:00.000Z", from: "atlas", to: "hush", text: noteFileEmbed(leaf, "x.pdf") }]));
  assert.equal((await w.open("nora", HUSH, leaf)).status, 200);
  const refusals = [
    // The note is held back from an editor.
    await w.open("kim", HUSH, leaf),
    // It names no such file.
    await w.open("kim", OPEN, leaf),
    await w.open("kim", "inbox/mail/direct/none.md", leaf),
    await w.open("kim", OPEN, "file-00000000000000000000000000000000.pdf"),
  ];
  for (const refused of refusals) assert.deepEqual([refused.status, refused.problem], [404, "This file can't be opened."]);
  // Nor through an AI's own door.
  const ai = await w.tool("kimAi", "fetch", { id: HUSH, args: { image: leaf } });
  assert.deepEqual([ai.isError, ai.text], [true, "not found"]);
});

test("a name can reach nothing but a stored file", async () => {
  const w = await world();
  await w.put("areas/names.md", "# Names\n\nprivacy.md ../privacy.md bindings.json notes/x.pdf file-1.pdf\n");
  for (const leaf of ["privacy.md", "../privacy.md", "bindings.json", "notes/x.pdf", "file-1.pdf", `file-/../${"a".repeat(32)}.pdf`, ".context/privacy.md", 7, null, ["a"]]) {
    assert.equal((await w.open("nora", "areas/names.md", leaf)).status, 404, String(leaf));
    assert.equal(noteFileRefFor(leaf), null, String(leaf));
  }
  assert.equal((await w.ask("nora", "{not json", "application/json")).status, 404);
  assert.equal((await w.ask("nora", JSON.stringify({ note: "areas/names.md", leaf: "a", who: "nora" }))).status, 404);
});

test("only the app's own client", async () => {
  const w = await world();
  assert.equal((await w.ask("noraAi", PDF, "application/pdf")).status, 403);
  assert.equal(w.bucket.size, 0);
});

test("a page on another origin is refused", async () => {
  const w = await world();
  assert.equal((await w.ask("nora", PDF, "application/pdf", { origin: "https://elsewhere.example" })).status, 403);
  assert.equal(w.bucket.size, 0);
});

test("someone who may only read opens a file and cannot add one", async () => {
  const w = await world();
  const { leaf } = await w.ask("nora", PDF, "application/pdf");
  await w.put("areas/plan.md", noteFileEmbed(leaf, "Plan.pdf"));
  assert.equal((await w.open("lee", "areas/plan.md", leaf)).status, 200);
  const refused = await w.ask("lee", XLSX, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.deepEqual([refused.status, refused.problem], [403, "You can read this workspace, not add to it."]);
  assert.equal(w.bucket.size, 1);
});

test("a file is what its bytes are, and one that is not kept says what to do", async () => {
  const w = await world();
  const text = (words) => new TextEncoder().encode(words);
  for (const [bytes, type] of [
    [text("<script>alert(1)</script>"), "application/pdf"],
    [text("<svg xmlns='http://www.w3.org/2000/svg'/>"), "image/svg+xml"],
    [PNG, "text/plain"],
    [PDF, "text/html"],
    [new Uint8Array([0x4d, 0x5a, 1, 2]), "application/octet-stream"],
    [PDF, "application/vnd.ms-excel"],
  ]) {
    const refused = await w.ask("nora", bytes, type);
    assert.deepEqual([refused.status, refused.problem], [415, "That kind of file can't be attached. Save it as a PDF and try again."], type);
  }
  assert.equal((await w.ask("nora", new Uint8Array(0), "text/plain")).status, 400);
  assert.equal(w.bucket.size, 0);
  const big = new Uint8Array(10 * 1024 * 1024 + 1);
  big.set(PDF);
  assert.deepEqual([(await w.ask("nora", big, "application/pdf")).status, w.bucket.size], [413, 0]);
});

test("a message's attached lines are told from its words, and never inside code", () => {
  const leaf = `file-${"a".repeat(32)}.pdf`;
  assert.deepEqual(splitAttached(`Look\n\n![[${leaf}|Plan.pdf]]\n![[upload-0123456789abcdef.webp]]`), {
    text: "Look",
    files: [{ leaf, name: "Plan.pdf", picture: false }, { leaf: "upload-0123456789abcdef.webp", name: "Picture", picture: true }],
  });
  const quoted = `\`\`\`\n![[${leaf}]]\n\`\`\``;
  assert.deepEqual(splitAttached(quoted), { text: quoted, files: [] });
  assert.deepEqual(splitAttached("![[notes/plan.md]]").files, []);
  assert.equal(noteFileEmbed(leaf, "a]]|b\n![[x"), `![[${leaf}|a b ! x]]`);
  assert.ok(embedName(`${"long ".repeat(60)}.docx`).endsWith("….docx"));
  assert.equal(kindOfFileName("Notes.MD").stored, "txt");
  assert.equal(kindOfFileName("run.exe"), null);
});

test("a message is shown in a list by its own words, past what it quotes and attaches", () => {
  const leaf = `file-${"a".repeat(32)}.pdf`;
  assert.equal(excerptOf("[topic: Ramp] > It grows by two meters\n\nWhy two?"), "Why two?");
  assert.equal(excerptOf(`![[${leaf}|Plan.pdf]]`), "Plan.pdf");
  assert.equal(excerptOf("> Only this"), "Only this");
  assert.equal(excerptOf("Plain first\n> quoted"), "Plain first");
});

test("a favicon is readable through the Markdown note that names it, including mixed-case extensions", async () => {
  const w = await world();
  const { leaf } = await w.ask("nora", PNG, "image/png");
  for (const note of ["areas/weekly.md", "areas/Weekly.MD"]) {
    await w.put(note, `---\nfavicon: ${leaf}\n---\n# Weekly\n`);
    const icon = await w.open("nora", note, leaf);
    assert.equal(icon.status, 200);
    assert.deepEqual(icon.bytes, PNG);
    assert.equal(icon.headers.get("content-type"), "image/png");
  }
});
