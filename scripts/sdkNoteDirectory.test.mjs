import test from "node:test";
import assert from "node:assert/strict";
import { readNoteDirectory } from "../packages/sdk/index.js";

test("a moved meeting keeps its heading and task counts across pages without exposing body text", async () => {
  const page = async ({folder, subfolders, cursor}) => {
    assert.equal(folder, "");
    assert.equal(subfolders, true);
    return { available: true, missing: cursor ? [] : ["pending.md"], cursor: cursor ? null : "next",
      notes: [{path: cursor ? "clients/a/b/c.md" : "other.md", text: "private body",
        props: JSON.stringify({properties: {type: cursor ? "meeting" : "other"}, heading: "Review", tasks: {open: 2, done: 1}})}] };
  };
  assert.deepEqual(await readNoteDirectory(page, (_, props) => props.type === "meeting"), {
    complete: false, rows: [{path: "clients/a/b/c.md", properties: {type: "meeting"}, heading: "Review", tasks: {open: 2, done: 1}}],
  });
});

test("reject unavailable pages and cursor loops", async () => {
  await assert.rejects(readNoteDirectory(async () => ({available: false})), /unavailable/);
  await assert.rejects(readNoteDirectory(async () => ({available: true, notes: [], missing: [], cursor: "same"})), /cursor/);
});

test("a standalone meetings host queries typed notes and projects a moved note", async () => {
  const { queryMeetingPage, meetingsFromNotes } = await import("../packages/meetings/src/directory.js");
  const { createDataClient } = await import("../packages/sdk/index.js");
  const client = createDataClient(async (path, request) => {
    assert.equal(path, "/files/folder-notes");
    assert.equal(request.folder, "client");
    assert.deepEqual(request.query.where.type, { eq: "meeting" });
    assert.equal(request.query.sort.started, "desc");
    assert.ok(request.query.select.includes("duration-ms"));
    return { kind: "noteQuery", nextCursor: null, rows: [
      {noteId: "1", path: "client/review.md", properties: { type: "meeting", attendees: ["Eli"] }},
    ] };
  });
  const page = await queryMeetingPage(client, "client");
  const [meeting] = meetingsFromNotes(page.rows, { id: "one", slug: "mine" });
  assert.equal(meeting.title, "review");
  assert.deepEqual(meeting.people, ["Eli"]);
});

test("meeting directory sorts timestamps by instant before limiting rows", async () => {
  const { newestMeetings } = await import("../packages/meetings/src/directory.js");
  const rows = [{ path: "a", when: "2026-12-28T10:00:00+02:00" }, { path: "b", when: "2026-12-28T09:00:00Z" }];
  assert.equal(newestMeetings(rows, Date.parse("2026-12-29"), 1)[0].path, "b");
});
