import test from "node:test";
import assert from "node:assert/strict";
import { countedInboxRows } from "../src/workspaceStore/botInbox.js";

test("counted inbox rows share the owed and note visibility rules", () => {
  const rows = [
    { kind: "mail", addressed: "one", note: "mail/open", thread: "one" },
    { kind: "mail", addressed: "everyone", note: "mail/open", thread: "fyi" },
    { kind: "mail", addressed: "one", note: "mail/private", thread: "private" },
    { kind: "routine", note: "routines/daily", thread: "routine" },
    { kind: "mail", addressed: "one", note: "mail/deleted", thread: "deleted" },
  ];
  const selected = countedInboxRows(rows, (row) => row.note === "mail/deleted" ? null : row.note, (path) => path !== "mail/private");
  assert.deepEqual(selected.map(({ row }) => row.thread), ["one", "routine"]);
});
