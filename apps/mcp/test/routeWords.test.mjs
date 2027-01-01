// Every route the gateway's front door serves is reachable at its own address, never read as a workspace name.
//
// The front door splits a first segment off as a workspace selector (`workspacePath.js` `splitWorkspacePath`)
// unless it is a reserved route word. A route whose word was never added answers 404 for everyone, while its own
// suite, which calls its handler directly, stays green. That has happened five times: `meetings`, `agent`,
// `approvals`, `machines`, and on 2026-11-09 `files`, which broke every delete, rename and duplicate in the app.
// So the route table is held to the list here: each route set the front door (`http/route.js`) dispatches on is
// listed, every path in it must survive the split unchanged, and every reserved word must be unclaimable as a
// username in the control plane (`apps/convex/functions/lib/names.ts`), or a person could hold the address.
//
// A new route set goes in ROUTE_SETS below. Sabotage: dropping `files` from RESERVED_FIRST_SEGMENTS fails the first
// case naming `/files/trash`; dropping `files` from the control plane's list fails the second.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { RESERVED_FIRST_SEGMENTS, splitWorkspacePath } from "../src/workspacePath.js";
import { DEVICE_PATHS } from "../src/http/deviceWorkspace.js";
import { MACHINE_PATHS } from "../src/machines/routes.js";
import { LOGIN_OUT_PATH } from "../src/http/loginOut.js";
import { MAC_SOCKET_PATH } from "../src/communications/macLink.js";
import { MACHINE_JOB_PATHS } from "../src/machines/jobRoutes.js";
import { MACHINE_APP_PATHS } from "../src/machines/appRoutes.js";
import { APP_ROUTES } from "../src/http/appRoutes.js";
import { TEX_COMPUTER_PATHS } from "../src/http/texComputer.js";
import { TEX_PAGE_PATHS } from "../src/http/texPage/serve.js";
import { APP_SEARCH_PATH } from "../src/http/appSearch.js";
import { APP_TIMINGS_PATH } from "../src/observability/appTimings.js";
import { TEX_PAGE_SOCKET_PATH } from "../src/http/texPage/live.js";
import { ACCESS_SOCKET_PATH, TREE_SOCKET_PATH } from "../src/live/presenceRoute.js";
import { LIVE_TICKET_PATH } from "../src/live/ticket.js";
import { FILE_OP_PATHS } from "../src/live/fileOpsRoute.js";
import { MEETING_SUMMARY_PATH } from "../src/meetings/summarize.js";
import { MOVER_PAGE_PATH } from "../src/moves/mover.js";
import { TEX_STORE_PATH } from "../src/texStore/door.js";
import { HISTORY_COPY_PATH, SEARCH_STORE_WIPE_PATH, TEXTS_ERASE_PATH } from "../src/searchStoreDoor.js";
import { THREADS_BACKFILL_PATH } from "../src/http/threadsBackfillDoor.js";
import { TRY_IT_PATH } from "../src/http/tryItDoor.js";
import { FEEDBACK_SHARING_PATH, LINE_ROUTES_PATH, STAFF_DATA_PATH } from "../src/http/texStaffDataDoor.js";
import { WORKSPACE_STORE_PATH } from "../src/workspaceStore/door.js";
import { IMAGE_UPLOAD_PATH } from "../src/notes/imageUploads.js";
import { SEARCH_TEST_SET_PATHS } from "../src/search/testSet/door.js";
import { BENCH_PATH } from "../src/searchBench/route.js";
import { MESSAGES_BACKUP_LOG_ROUTE } from "../src/communications/messagesBackupRead.js";
import { MESSAGES_BACKUP_ROUTE } from "../../../packages/communications/src/backup.js";
import { NOTE_READ_PATH } from "../src/live/noteReadRoute.js";
import { NOTE_READ_MANY_PATH } from "../src/live/noteReadManyRoute.js";
import { NOTE_WRITE_PATH } from "../src/live/noteWriteRoute.js";
import { NOTE_VISIBILITY_PATH } from "../src/live/noteVisibilityRoute.js";
import { FOLDER_NOTES_PATH } from "../src/live/folderNotesRoute.js";
import { PROJECT_LIST_PATH } from "../src/live/projectListRoute.js";
import { INDEX_PATH } from "../src/apps/indexes.js";
import { TRASH_LIST_PATH } from "../src/live/trashListRoute.js";
import { BOT_STORES_PATH } from "../src/live/botStoresRoute.js";
import { TREE_MANIFEST_PATH } from "../src/live/treeManifestRoute.js";
import { MAIL_NOTES_PATH } from "../src/live/mailNotesRoute.js";
import { ATTACHMENT_PATH } from "../src/live/attachmentRoute.js";
import { METRICS_PATH } from "../src/live/metricsRoute.js";
import { SEAT_PATH } from "../src/live/seatRoute.js";
import { PHONES_PATH } from "../src/live/phonesRoute.js";

/** Every route set `http/route.js` dispatches on by exact path, by name. */
const ROUTE_SETS = {
  DEVICE_PATHS,
  MACHINE_PATHS,
  LOGIN_OUT_PATH: [LOGIN_OUT_PATH],
  MAC_SOCKET_PATH: [MAC_SOCKET_PATH],
  MACHINE_JOB_PATHS,
  MACHINE_APP_PATHS,
  APP_ROUTES: [...APP_ROUTES.keys()],
  TEX_COMPUTER_PATHS,
  TEX_PAGE_PATHS,
  APP_SEARCH_PATH: [APP_SEARCH_PATH],
  APP_TIMINGS_PATH: [APP_TIMINGS_PATH],
  TEX_PAGE_SOCKET_PATH: [TEX_PAGE_SOCKET_PATH],
  LIVE_SOCKETS: [TREE_SOCKET_PATH, ACCESS_SOCKET_PATH, LIVE_TICKET_PATH],
  FILE_OP_PATHS,
  MEETING_SUMMARY_PATH: [MEETING_SUMMARY_PATH],
  // The Worker-side texting routes (the value Tex's Worker serves at `/agent/*`).
  TEXTING_ROUTES: ["/agent/steer", "/agent/events", "/agent/chat", "/agent/cancel", "/agent/go", "/agent/stale"],
  MOVER_PAGE_PATH: [MOVER_PAGE_PATH],
  TEX_STORE_PATH: [TEX_STORE_PATH],
  SEARCH_STORE_WIPE_PATH: [SEARCH_STORE_WIPE_PATH],
  TEXTS_ERASE_PATH: [TEXTS_ERASE_PATH],
  HISTORY_COPY_PATH: [HISTORY_COPY_PATH],
  THREADS_BACKFILL_PATH: [THREADS_BACKFILL_PATH],
  TRY_IT_PATH: [TRY_IT_PATH],
  STAFF_DATA_PATH: [STAFF_DATA_PATH],
  LINE_ROUTES_PATH: [LINE_ROUTES_PATH],
  FEEDBACK_SHARING_PATH: [FEEDBACK_SHARING_PATH],
  WORKSPACE_STORE_PATH: [WORKSPACE_STORE_PATH],
  IMAGE_UPLOAD_PATH: [IMAGE_UPLOAD_PATH],
  SEARCH_TEST_SET: SEARCH_TEST_SET_PATHS,
  BENCH_PATH: [BENCH_PATH],
  MESSAGES_BACKUP_LOG_ROUTE: [MESSAGES_BACKUP_LOG_ROUTE],
  MESSAGES_BACKUP_ROUTE: [MESSAGES_BACKUP_ROUTE],
  NOTE_READ_PATH: [NOTE_READ_PATH],
  NOTE_READ_MANY_PATH: [NOTE_READ_MANY_PATH],
  NOTE_WRITE_PATH: [NOTE_WRITE_PATH],
  NOTE_VISIBILITY_PATH: [NOTE_VISIBILITY_PATH],
  FOLDER_NOTES_PATH: [FOLDER_NOTES_PATH],
  PROJECT_LIST_PATH: [PROJECT_LIST_PATH],
  INDEX_PATH: [INDEX_PATH],
  TRASH_LIST_PATH: [TRASH_LIST_PATH],
  BOT_STORES_PATH: [BOT_STORES_PATH],
  TREE_MANIFEST_PATH: [TREE_MANIFEST_PATH],
  MAIL_NOTES_PATH: [MAIL_NOTES_PATH],
  ATTACHMENT_PATH: [ATTACHMENT_PATH],
  METRICS_PATH: [METRICS_PATH],
  SEAT_PATH: [SEAT_PATH],
  PHONES_PATH: [PHONES_PATH],
  // Exact paths `route.js` names inline.
  INLINE: ["/mcp", "/mcp/chatgpt", "/mcp/chatgpt/v2", "/inbox", "/agent", "/presence", "/collaboration", "/agent-activity", "/approvals"],
};

for (const [name, paths] of Object.entries(ROUTE_SETS)) {
  test(`${name}: every route is reached at its own address, never read as a workspace`, () => {
    const list = [...paths];
    assert.ok(list.length > 0, `${name} lists no paths`);
    for (const path of list) assert.deepEqual(splitWorkspacePath(path), { slug: null, path }, `${name} ${path}`);
  });

  test(`${name}: every route is reached the same way with a workspace named in front of it`, () => {
    for (const path of paths) assert.deepEqual(splitWorkspacePath(`/@someone${path}`), { slug: "someone", path }, `${name} ${path}`);
  });
}

test("every reserved route word is a name nobody can claim in the control plane", () => {
  const names = readFileSync(new URL("../../convex/functions/lib/names.ts", import.meta.url), "utf8");
  const start = names.indexOf("const PRODUCT_RESERVED_NAMES");
  assert.ok(start >= 0, "the control plane's reserved list was found");
  const listed = new Set([...names.slice(start, names.indexOf("];", start)).matchAll(/^\s*"([^"]+)",/gm)].map((match) => match[1]));
  const missing = [];
  for (const word of RESERVED_FIRST_SEGMENTS) {
    // `t` (the retired token prefix) is shorter than any handle, and `.well-known` is no handle's shape.
    if (word.length < 2 || !/^[a-z0-9-]+$/.test(word)) continue;
    if (!listed.has(word)) missing.push(word);
  }
  assert.deepEqual(missing, [], "route words the control plane lets a person claim");
});

test("every route constant the front door dispatches on is in ROUTE_SETS", () => {
  // The list above is only a guard if nobody can forget to add to it: each `path === NAME` and `NAME.has(path)` in
  // `http/route.js` must name a set here (or one built from it).
  const route = readFileSync(new URL("../src/http/route.js", import.meta.url), "utf8");
  const named = new Set([...route.matchAll(/path === ([A-Z][A-Z0-9_]+)|([A-Z][A-Z0-9_]+)\.has\(path\)/g)].map((m) => m[1] ?? m[2]));
  const covered = new Set([...Object.keys(ROUTE_SETS), "TREE_SOCKET_PATH", "ACCESS_SOCKET_PATH", "MAIL_SOCKET_PATH", "LIVE_TICKET_PATH"]);
  assert.deepEqual([...named].filter((n) => !covered.has(n)), [], "route constants with no route set here");
});
