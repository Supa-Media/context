// SUPA-236: a review's `note` and `thread` (what is reviewed) reach only a reader who can open that note, and a
// requester can only point a review at a note they can open themselves.
import assert from "node:assert/strict";
import { test } from "node:test";

import { reviewAction } from "../src/approvals/reviewAction.js";

const ID = "rv-0123456789abcdef0123456789abcdef";
function client(readable, view = { ok: true, id: ID, topic: "T", status: "pending", revision: 1, note: "projects/x/brief.md", thread: "t_1" }) {
  const calls = [];
  return {
    calls,
    rows: { lookup: async ({ paths }) => ({ rows: paths.map((path) => ({ path, found: readable.includes(path) })) }) },
    positionReview: async (call) => {
      calls.push(call);
      return call.call === "view" ? view : { ok: true };
    },
  };
}
const principal = { observer: false, actors: ["user-a"] };
const reader = { userId: "user-a", scope: "team" };

test("read keeps the note and thread for a reader who can open the note", async () => {
  const seen = await reviewAction({ client: client(["projects/x/brief.md"]), reader, principal, args: { action: "read", id: ID } });
  assert.equal(seen.note, "projects/x/brief.md");
  assert.equal(seen.thread, "t_1");
});

test("read drops the note and thread for a reader who can't open it, and still answers the review", async () => {
  const seen = await reviewAction({ client: client([]), reader, principal, args: { action: "read", id: ID } });
  assert.equal(seen.ok, true);
  assert.equal(seen.topic, "T");
  assert.equal("note" in seen || "thread" in seen, false);
});

test("a request may point only at a note its requester can open", async () => {
  const args = { action: "request", position: "pos-1", topic: "T", revision: 1, require: [{ position: "pos-2" }], note: "projects/x/brief.md", thread: "t_1" };
  const open = client(["projects/x/brief.md"]);
  await reviewAction({ client: open, reader, principal, args });
  assert.equal(open.calls[0].note, "projects/x/brief.md");
  assert.equal(open.calls[0].thread, "t_1");
  const shut = client([]);
  await assert.rejects(reviewAction({ client: shut, reader, principal, args }));
  assert.equal(shut.calls.length, 0);
});
