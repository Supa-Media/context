/**
 * The Electron app's Messages backup and this one, on the same made-up Mac,
 * must send the same requests and stop in the same place.
 *
 * Each round makes a home folder from a seed (texts, tapbacks, edits, unsends,
 * archived bodies, odd characters, files, contacts), then runs both apps against a
 * gateway that writes down every request: a first copy, a copy the gateway
 * refuses part way, and a second visit after more texts, edits and unsends. In
 * the last, the new app also takes over the Electron app's cursor file, which
 * is what a person's Mac does when it updates. Nothing here is a real text.
 *
 *   cargo build --release --example copy_all && node parity/run.mjs [rounds] [first seed]
 *
 * Needs /usr/bin/sqlite3, which the Electron app runs. Goes with the Electron
 * app, when that goes.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

const run = promisify(execFile);
const here = import.meta.dirname;
const APPS = {
  electron: ["node", "--no-warnings", "--experimental-strip-types", join(here, "electron.mjs")],
  rust: [process.env.COPY_ALL ?? join(here, "../target/release/examples/copy_all")],
};
const APPLE_EPOCH_MS = Date.UTC(2001, 0, 1);
const NOW = Date.now();
const appleNs = (ms) => BigInt(Math.round(ms) - APPLE_EPOCH_MS) * 1_000_000n + 123_456n;

/** A small seeded generator (mulberry32), so a failing round can be run again. */
function dice(seed) {
  const roll = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n) => Math.floor(roll() * n);
  return { below, chance: (p) => roll() < p, pick: (list) => list[below(list.length)] };
}

const WORDS = ["Dinner", "at 4?", "rice", "é☕", "👩\u200d👩\u200d👧", "“quoted”", '"', "\\", "\n", "\t", "\u007f", "\u0085", "\u00a0", "\ufeff", "\u2028", "\u202e", "  ", "'); DROP TABLE chat;--", "ﬁ", "𝔘"];
// No other control characters, and no bytes that are not UTF-8: sqlite3 3.45's -json garbles both, and the
// Electron app sends what it writes. This app reads them right (`library_tests.rs`).
const words = (d, most = 6) => Array.from({ length: d.below(most) }, () => d.pick(WORDS)).join(d.pick(["", " "]));

function archived(d) {
  const text = Buffer.from(words(d, d.chance(0.1) ? 400 : 6));
  const length = text.length > 0x80 || d.chance(0.2) ? Buffer.from([0x81, text.length & 255, text.length >> 8]) : Buffer.from([text.length]);
  const noise = Buffer.from(Array.from({ length: d.below(30) }, () => d.below(256)));
  const marker = Buffer.from(d.chance(0.9) ? "NSString" : "NSNumber");
  return Buffer.concat([Buffer.from("streamtyped NSString "), noise, marker, noise.subarray(0, d.below(8)), length, text, noise]);
}

const COLUMNS = {
  old: "ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT, handle_id INTEGER, date INTEGER, is_from_me INTEGER, associated_message_type INTEGER, associated_message_guid TEXT, attributedBody BLOB",
  new: ", date_edited INTEGER, date_retracted INTEGER, thread_originator_guid TEXT, service TEXT",
};

class Mac {
  constructor(home, d) {
    Object.assign(this, { home, d, row: 0, file: 0, newer: d.chance(0.8), chats: 1 + d.below(12), handles: 1 + d.below(15) });
  }

  async make() {
    const { d } = this;
    this.attachments = join(this.home, "Library/Messages/Attachments");
    await mkdir(this.attachments, { recursive: true });
    this.db = new DatabaseSync(join(this.home, "Library/Messages/chat.db"));
    if (d.chance(0.5)) this.db.exec("PRAGMA journal_mode = wal");
    this.db.exec(`CREATE TABLE message (${COLUMNS.old}${this.newer ? COLUMNS.new : ""});
      CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, guid TEXT, chat_identifier TEXT, display_name TEXT, service_name TEXT, account_login TEXT);
      CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT);
      CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
      CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
      CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY, guid TEXT, filename TEXT, mime_type TEXT, total_bytes INTEGER, transfer_name TEXT);
      CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER);`);
    this.addresses = Array.from({ length: this.handles }, (_, i) => d.pick([`+1555010${1000 + i}`, `Person${i}@Example.com`, `${22000 + i}`, `\u{1F600}${i}`, `\uFF01${i}`]));
    this.addresses.forEach((address, i) => this.insert("handle", { ROWID: i + 1, id: address }));
    for (let i = 1; i <= this.chats; i += 1) {
      const service = d.pick(["iMessage", "SMS", "RCS", "Pigeon", null]);
      this.insert("chat", { ROWID: i, guid: `${d.pick(["iMessage;-;", "\u{1F600}", "\uFF01"])}chat-${i}`, display_name: d.pick([null, "", words(d)]), service_name: service, account_login: d.pick([null, "", "P:+15550104410", "e:ada@example.com"]) });
      for (let n = d.below(6); n > 0; n -= 1) this.insert("chat_handle_join", { chat_id: i, handle_id: 1 + d.below(this.handles) });
    }
    for (const source of ["", "Sources/ABC-1", "Sources/not one"]) this.contacts(join(this.home, "Library/Application Support/AddressBook", source));
  }

  contacts(folder) {
    const { d } = this;
    execMkdir(folder);
    const db = new DatabaseSync(join(folder, "AddressBook-v22.abcddb"));
    db.exec(`CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZFIRSTNAME TEXT, ZLASTNAME TEXT, ZNICKNAME TEXT, ZORGANIZATION TEXT);
      CREATE TABLE ZABCDPHONENUMBER (ZOWNER INTEGER, ZFULLNUMBER TEXT); CREATE TABLE ZABCDEMAILADDRESS (ZOWNER INTEGER, ZADDRESS TEXT);`);
    this.addresses.forEach((address, i) => {
      const part = () => d.pick([null, "", " Ada ", "Okafor", words(d, 3)]);
      db.prepare("INSERT INTO ZABCDRECORD VALUES (?, ?, ?, ?, ?)").run(i, part(), part(), part(), part());
      const table = address.includes("@") ? "ZABCDEMAILADDRESS" : "ZABCDPHONENUMBER";
      const spelled = address.startsWith("+1555") ? d.pick([address, `(555) ${address.slice(5, 8)}-${address.slice(8)}`]) : address.toUpperCase();
      if (d.chance(0.7)) db.prepare(`INSERT INTO ${table} VALUES (?, ?)`).run(i, spelled);
    });
    db.close();
  }

  insert(table, row) {
    const names = Object.keys(row);
    this.db.prepare(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...Object.values(row));
  }

  /** `count` more rows, their changes timed after `now` when they are to be found as changes. */
  async texts(count, changedAt) {
    const { d } = this;
    this.db.exec("BEGIN");
    for (let n = 0; n < count; n += 1) {
      this.row += d.chance(0.95) ? 1 : 1 + d.below(2500);
      const id = this.row;
      const type = d.chance(0.8) ? 0 : d.pick([1000, 2000, 2003, 2006, 3001, 3006, 4000]);
      const when = () => (d.chance(0.05) ? appleNs(changedAt + d.below(1e6)) : d.pick([0n, null]));
      this.insert("message", {
        ROWID: id,
        guid: `G-${id}`,
        text: d.pick([null, "", words(d), words(d), "plain words"]),
        handle_id: d.below(this.handles + 2),
        date: d.pick([null, 0n, -5n, ...Array(20).fill(appleNs(NOW - 86_400_000 * d.below(3000) - 3_600_000))]),
        is_from_me: d.pick([0, 1, null]),
        associated_message_type: type,
        associated_message_guid: d.pick([null, `p:0/G-${id}`, `bp:G-${id}`, `G-${id}`, "p:odd"]),
        attributedBody: d.chance(0.4) ? archived(d) : null,
        ...(this.newer ? { date_edited: when(), date_retracted: when(), thread_originator_guid: d.pick([null, null, "", "G-1"]), service: d.pick(["iMessage", "SMS", null]) } : {}),
      });
      for (let c = d.chance(0.97) ? 1 : d.below(3); c > 0; c -= 1) this.insert("chat_message_join", { chat_id: 1 + d.below(this.chats), message_id: id });
      if (d.chance(0.08)) await this.attach(id);
    }
    this.db.exec("COMMIT");
  }

  async attach(message) {
    const { d } = this;
    this.file += d.chance(0.9) ? 1 : 1 + d.below(500);
    const id = this.file;
    const name = `${id}${d.pick([".HEIC", ".MOV", ".pdf", ".mp4", "", ".pluginPayloadAttachment", ".tar.gz"])}`;
    const bytes = Buffer.from(words(d, 40));
    const path = join(this.attachments, name);
    if (d.chance(0.8)) await writeFile(path, bytes);
    else if (d.chance(0.3)) await symlink(join(this.home, "Library/Messages/chat.db"), path);
    this.insert("attachment", {
      ROWID: id,
      guid: d.chance(0.97) ? `AT-${id}` : d.pick([null, ""]),
      filename: d.pick([...Array(8).fill(`~/Library/Messages/Attachments/${name}`), path, `~/Library/Messages/Attachments/../Attachments/${name}`, "~/Library/Messages/Attachments/../chat.db", null]),
      mime_type: d.pick([null, "", "image/heic", "Video/MP4", "application/pdf"]),
      total_bytes: d.pick([null, bytes.length, bytes.length, bytes.length, -1, 26_214_401]),
      transfer_name: d.pick([null, "", name, name, name, ` ${words(d)}.jpg `]),
    });
    this.insert("message_attachment_join", { message_id: message, attachment_id: id });
  }

  /** Edits and unsends of texts already copied. */
  change(count, at) {
    if (!this.newer) return;
    for (let n = 0; n < count; n += 1) {
      const column = this.d.pick(["date_edited", "date_retracted"]);
      this.db.prepare(`UPDATE message SET text = 'changed', ${column} = ? WHERE ROWID = ?`).run(appleNs(at + n), 1 + this.d.below(this.row));
    }
  }
}

function execMkdir(folder) {
  process.getBuiltinModule("node:fs").mkdirSync(folder, { recursive: true });
}

/** One app's whole visit: every request it made, its last status, and its cursor. */
async function visit(app, home, data, { refuseAt = Infinity, status = 401, videos = false } = {}) {
  const requests = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks);
      requests.push({
        line: `${request.method} ${request.url}`,
        type: request.headers["content-type"],
        authorization: request.headers.authorization,
        body: request.url.endsWith("/batch") ? body.toString() : createHash("sha256").update(body).digest("hex"),
      });
      const refused = requests.length >= refuseAt;
      response.writeHead(refused ? status : 200, { connection: "close" }).end(refused ? "no" : '{"ok":true}');
    });
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const [command, ...before] = APPS[app];
  const started = performance.now();
  const env = { PATH: process.env.PATH, HOME: home, ...(videos ? { VIDEOS: "1" } : {}) };
  const { stdout } = await run(command, [...before, `http://127.0.0.1:${server.address().port}/mcp`, data], { env });
  const ms = performance.now() - started;
  server.close();
  const said = JSON.parse(stdout.trim().split("\n").at(-1));
  assert.equal(typeof (said.lastSyncedAt ?? 0), "number");
  said.lastSyncedAt = said.lastSyncedAt !== null;
  const cursor = JSON.parse(await readFile(join(data, "messages-backup-cursor.json"), "utf8").catch(() => "null"));
  return { requests, said, cursor, ms };
}

/** Equal, or a failure that shows only the part that differs. */
function sameText(rust, electron = "", what) {
  if (rust === electron) return;
  let at = 0;
  while (rust[at] === electron[at]) at += 1;
  const near = (text) => text.slice(Math.max(0, at - 200), at + 200);
  assert.fail(`${what} differs at ${at}\n  rust:     ${near(rust)}\n  electron: ${near(electron)}`);
}

/** Both apps on the same Mac. The first look's own instant is the clock's, and is all that may differ. */
async function compare(what, mac, data, options, ms) {
  const electron = await visit("electron", mac.home, join(data, "electron"), options);
  const rust = await visit("rust", mac.home, join(data, "rust"), options);
  for (const visit of [electron, rust]) if (options.firstLook && visit.cursor) delete visit.cursor.changesAfterNs;
  rust.requests.forEach((request, nth) => sameText(JSON.stringify(request), JSON.stringify(electron.requests[nth]), `${what}: request ${nth}`));
  assert.equal(rust.requests.length, electron.requests.length, `${what}: how many requests`);
  assert.deepEqual(rust.said, electron.said, `${what}: the statuses differ`);
  assert.deepEqual(rust.cursor, electron.cursor, `${what}: the cursors differ`);
  ms.electron += electron.ms;
  ms.rust += rust.ms;
  return electron;
}

const [rounds = 20, first = 1] = process.argv.slice(2).map(Number);
const ms = { electron: 0, rust: 0 };
const seen = { requests: 0, records: 0, files: 0 };
for (let seed = first; seed < first + rounds; seed += 1) {
  const root = await mkdtemp(join(tmpdir(), "messages-parity-"));
  try {
    const d = dice(seed);
    const mac = new Mac(join(root, "home"), d);
    await mac.make();
    await mac.texts(d.pick([0, 3, 200, 1500, 4000]), NOW - 9e8);
    const videos = d.chance(0.5);
    const at = `seed ${seed}`;
    const visits = [
      await compare(`${at}, refused part way`, mac, join(root, "refused"), { videos, firstLook: true, refuseAt: 1 + d.below(12), status: d.pick([400, 401, 403, 413, 500, 429, 302]) }, ms),
      await compare(`${at}, carrying on after the refusal`, mac, join(root, "refused"), { videos, firstLook: true }, ms),
      await compare(`${at}, first copy`, mac, join(root, "whole"), { videos, firstLook: true }, ms),
    ];
    // The Mac updates: the new app starts from the file the Electron app left.
    await mkdir(join(root, "updated"));
    for (const app of ["electron", "rust"]) await cp(join(root, "whole/electron"), join(root, "updated", app), { recursive: true });
    await mac.texts(d.pick([0, 1, 40, 1200]), NOW + 9e8);
    mac.change(d.below(60), NOW + 2e9);
    visits.push(await compare(`${at}, taking over from the Electron app`, mac, join(root, "updated"), { videos }, ms));
    for (const { requests } of visits) {
      seen.requests += requests.length;
      for (const { line, body } of requests) {
        if (line.endsWith("/batch")) seen.records += JSON.parse(body).records.length;
        else seen.files += 1;
      }
    }
  } catch (error) {
    console.error(`Failed at seed ${seed}. Run it alone with: node parity/run.mjs 1 ${seed}`);
    throw error;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
console.log(`${rounds} made-up Macs, ${rounds * 4} visits by each app: the same ${seen.requests} requests (${seen.records} records, ${seen.files} files).`);
console.log(`Time: Electron app's code ${Math.round(ms.electron)} ms, this app's ${Math.round(ms.rust)} ms.`);
