/**
 * Mail inside an app's own folder (`src/apps/folderMail.js`): Projects' `mail.md` and who answers it, a second app's
 * beside it, and neither with no app registered. Fake values only.
 *
 * Sabotage: let a project with no bot on its `owner:` fall through to the area's rule, or skip the second app → these fail.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { appMail } from "../src/apps/bindings/mail.js";
import { folderMail } from "../src/apps/folderMail.js";
import { projectFolderMail } from "../src/projects/folderMail.js";
import { areaOfMailNote, botOfArea } from "../src/workspaceStore/botMail.js";

const bots = { cardOfMail: (name) => (["ledger", "notetaker"].includes(name) ? {} : null), mailOf: (name) => name.toLowerCase(), seatOf: () => "helper" };
const props = (properties) => JSON.stringify({ properties });
const meetings = { id: "meetings", folderOf: (path) => /^(meetings\/[^/]+)\/thread\.md$/.exec(path)?.[1] ?? null, heardBy: ({ meeting }) => (meeting ? "@ben, Notetaker" : undefined) };

test("a project's mail is its folder's, answered by the first bot its owner line names", () => {
  assert.equal(areaOfMailNote("projects/launch/mail.md"), "projects/launch");
  assert.equal(botOfArea(props({ id: "FAKE-7", owner: "@ana, role:pos-1, Ledger" }), bots), "Ledger");
  assert.equal(botOfArea(props({ id: "FAKE-7", owner: "@ana" }), bots), null, "a person is nobody here, not their delegate");
  assert.equal(botOfArea(props({ owner: "@ana" }), bots), "helper", "an area keeps its own rule");
});

test("a person, a role and Tex are never the bot that hears it, card or not", () => {
  const everybody = { cardOfMail: () => ({}), mailOf: (name) => name.toLowerCase() };
  const heard = (owner) => folderMail([projectFolderMail]).holder({ id: "FAKE-7", owner }, everybody);
  assert.equal(heard("role:pos-1; Tex; Ledger"), "Ledger");
  assert.equal(heard("role: pos-1"), null);
  assert.equal(heard("tex"), null);
  assert.equal(heard(["Ledger", "Notetaker"]), "Ledger");
  assert.equal(heard(undefined), null);
});

test("a second app's folder answers beside Projects', and no folder does with no app", () => {
  const both = folderMail([projectFolderMail, meetings]);
  assert.deepEqual(["projects/launch/mail.md", "meetings/monday/thread.md", "notes/mail.md"].map(both.folderOf), ["projects/launch", "meetings/monday", null]);
  assert.deepEqual([{ id: "FAKE-7", owner: "Ledger" }, { meeting: 1 }, {}].map((each) => both.holder(each, bots)), ["Ledger", "Notetaker", undefined]);
  assert.equal(appMail.isMail("meetings/monday/thread.md"), false);
  assert.deepEqual([folderMail([]).isMail("projects/launch/mail.md"), folderMail([]).holder({ id: "FAKE-7" }, bots)], [false, undefined]);
});
