/**
 * The agent mail source (`src/data/sync/runMail.js`, `projects/mail-threading/about.md` PR 4): an owner arms a
 * `source: mail` folder, and its two owners-only sheets fill from the workspace object's own threads and its ledger of
 * bot sends, with no words, topics, names of notes or paths in any row.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataNamespace, guestRules, NOW, noteId, RULES, roleOf, skip, world } from "./dataSyncWorld.mjs";
import { R2Store } from "../src/store/r2.js";
import { parseSheet } from "../src/sheets/csv.js";
import { mailRows, MAIL_SHEETS } from "../src/data/sync/runMail.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import mail from "../../../packages/shared/src/mail.cjs";
import comments from "../../../packages/shared/src/comments.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";

const MAIL_RULES = { ...RULES, etag: "m.m", folders: [...RULES.folders, { prefix: "data/mail", visibility: "private" }] };
const at = (minutes) => new Date(NOW + minutes * 60_000).toISOString();

/** A note's text with these mail lines in it. */
function mailNote(...entries) {
  let text = "# Mail with Workhorse\n";
  for (const entry of entries) {
    const outcome = mail.appendMail(text, { kind: "mail", ...entry });
    assert.ok(!outcome.error, outcome.error);
    text = comments.applyChanges(text, outcome.changes);
  }
  return text;
}

/** Alice's workspace with a mail source, its two sheets owners only, and agent mail in two areas. */
async function mailWorld({ rules = MAIL_RULES } = {}) {
  const w = await world();
  w.env.DATA_SYNC = w.data = dataNamespace({ env: w.env }, { now: () => w.clock.now, openStore: (answer) => new R2Store(w.buckets.get(answer.binding.workspaceId)) });
  const who = w.alice;
  const ids = { about: noteId(40), threads: noteId(41), senders: noteId(42), ops: noteId(43), devops: noteId(44) };
  who.object.store.rows.put([
    { id: "d-mail", path: "data/mail", kind: "folder", at: 1 },
    { id: "f-mabout", path: "data/mail/about.md", kind: "file", at: 2, storageKey: `notes/${ids.about}.md`, noteId: ids.about, etag: "e-ma" },
    { id: "f-mthreads", path: "data/mail/threads.csv", kind: "file", at: 3, storageKey: `files/${ids.threads}.csv`, noteId: ids.threads, etag: "e-mt" },
    { id: "f-msenders", path: "data/mail/senders.csv", kind: "file", at: 4, storageKey: `files/${ids.senders}.csv`, noteId: ids.senders, etag: "e-ms" },
    { id: "d-ops", path: "areas/ops/mail", kind: "folder", at: 5 },
    { id: "f-ops", path: "areas/ops/mail/workhorse.md", kind: "file", at: 6, storageKey: `notes/${ids.ops}.md`, noteId: ids.ops, etag: "e-ops" },
    { id: "d-devops", path: "areas/devops/mail", kind: "folder", at: 7 },
    { id: "f-devops", path: "areas/devops/mail/billy.md", kind: "file", at: 8, storageKey: `notes/${ids.devops}.md`, noteId: ids.devops, etag: "e-dev" },
  ]);
  await who.object.store.objects.put(`notes/${ids.about}.md`, "---\nsource: mail\nname: Agent mail\n---\n\nHow agent mail threads.\n");
  // An ask answered after 30 minutes with a topic, and a line from before threads still waiting.
  await who.object.store.objects.put(
    `notes/${ids.ops}.md`,
    mailNote(
      { at: at(-120), from: "steve-jobs", to: "workhorse", text: "[topic: Launch date] Can launch move up?" },
      { at: at(-90), from: "workhorse", to: "steve-jobs", replyTo: at(-120), text: "Yes, once the dry run reads zero." },
    ),
  );
  await who.object.store.objects.put(`notes/${ids.devops}.md`, mailNote({ at: at(-60), from: "billy", to: "workhorse", text: "Secret plan for the splice scan" }));
  for (const name of ["threads", "senders"]) await who.bucket.put(`files/${ids[name]}.csv`, "");
  const client = workspaceClient(w.env, who.pwid);
  await client.rules.put(rules, "member");
  await client.rules.put(guestRules(rules), "guest");
  who.object.store.rows.putRules(rules);
  w.mail = { ids, client, sheet: async (name) => parseSheet((await (await who.bucket.get(`files/${ids[name]}.csv`))?.text()) ?? "") };
  return w;
}

test("an ask carries when it was first answered, and a later wait never moves it", () => {
  const events = mail.parseMail(
    mailNote(
      { at: at(0), from: "billy", to: "workhorse", text: "[topic: Splice scan] Run it?" },
      { at: at(30), from: "workhorse", to: "billy", replyTo: at(0), text: "Ran it." },
      { at: at(40), from: "billy", to: "workhorse", replyTo: at(0), text: "Again?" },
      { at: at(90), from: "workhorse", to: "billy", replyTo: at(0), text: "Again." },
    ),
  ).events;
  const [thread] = threads.threadsOf(events, Date.parse(at(91)));
  assert.equal(thread.answeredAt, at(30));
  const [open] = threads.threadsOf(events.slice(0, 1), Date.parse(at(1)));
  assert.equal(open.answeredAt, null);
});

test("a thread row is an opaque id, counts and times: no words, topic, name or path", async () => {
  const rows = await mailRows({
    now: NOW,
    notes: [
      {
        path: "areas/ops/mail/workhorse.md",
        folder: "areas/ops/mail/",
        threads: [{ id: "t_ab12", at: at(-120), kind: "ask", topic: "Launch date", excerpt: "Can launch", state: "waiting", waitingOn: "workhorse", since: at(-45), replies: 2, answeredAt: null, from: "steve-jobs", to: "workhorse" }],
      },
    ],
    tally: [
      { path: "areas/ops/mail/workhorse.md", sender: "billy", client: "Claude", filed: 3, refused: 1, wouldRefuse: 2, fixed: 1, again: 0 },
      { path: "areas/devops/mail/billy.md", sender: "billy", client: "Codex", filed: 1, refused: 0, wouldRefuse: 0, fixed: 0, again: 0 },
      { path: "areas/devops/mail/billy.md", sender: "Not A Bot!", filed: 9 },
    ],
  });
  assert.equal(rows.threads.length, 1);
  const [row] = rows.threads;
  assert.match(row.id, /^[0-9a-f]{16}$/);
  assert.deepEqual({ ...row, id: "x" }, { id: "x", opened: at(-120).replace(/\.\d{3}Z$/, "Z"), kind: "ask", threaded: "1", replies: "2", messages: "3", state: "waiting", answered: "", waited: "45" });
  for (const word of ["Launch", "workhorse", "steve-jobs", "areas/", "Can launch"]) assert.equal(JSON.stringify(rows.threads).includes(word), false, word);
  assert.deepEqual(rows.senders, [{ id: "2026-11-25:billy", day: "2026-11-25", sender: "billy", filed: "4", refused: "1", would_refuse: "2", fixed: "1", again: "0" }]);
  assert.deepEqual(Object.keys(MAIL_SHEETS), ["threads", "senders"]);
});

test("an owner arms it, and both sheets fill from the workspace's own mail", { skip }, async () => {
  const w = await mailWorld();
  await w.mail.client.mail.filed({ path: "areas/ops/mail/workhorse.md", sender: "workhorse", client: "Claude", outcome: "would_refuse", scope: "private", groups: [], audience: "member", userId: "uAlice" });
  const armed = await arm(w, w.alice, "data/mail/about.md");
  assert.equal(armed.status, 200, JSON.stringify(armed.body));
  assert.equal(armed.body.last.outcome, "ok", JSON.stringify(armed.body.last));

  const sheet = await w.mail.sheet("threads");
  assert.deepEqual(sheet.columns.map((column) => column.name), MAIL_SHEETS.threads.columns.map((column) => column.name));
  const byKind = sheet.rows.map((row) => [row.threaded, row.state, row.replies, row.answered === "" ? "" : "answered", row.waited]).sort();
  // The object judges quiet threads by its own clock, so the answered one has closed itself by now.
  // The untitled ask is from before threads and long quiet, so it reads archived (closed).
  assert.deepEqual(byKind, [["0", "closed", "0", "", ""], ["1", "closed", "1", "answered", ""]]);
  const senders = await w.mail.sheet("senders");
  assert.deepEqual(senders.rows.map((row) => [row.sender, row.would_refuse]), [["workhorse", "1"]]);
  const text = (await (await w.alice.bucket.get(`files/${w.mail.ids.threads}.csv`)).text());
  for (const word of ["Secret plan", "Launch date", "areas/"]) assert.equal(text.includes(word), false, word);
});

test("a sheet anyone but owners can open stops the source before any mail is read, and an editor can't arm it", { skip }, async () => {
  const team = await mailWorld({ rules: RULES });
  const armed = await arm(team, team.alice, "data/mail/about.md");
  assert.equal(armed.body.last.outcome, "stopped");
  assert.match(armed.body.last.said, /more than this workspace's owners/);
  assert.equal((await team.mail.sheet("threads")).rows.length, 0);

  const editor = await mailWorld();
  await roleOf(editor, editor.alice, "editor");
  const asEditor = await arm(editor, editor.alice, "data/mail/about.md");
  assert.notEqual(asEditor.status, 200);
});
