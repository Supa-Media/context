/**
 * ONE MOVE FOR NOTES AND FOLDERS, ONE OR MANY (Dev, 2026-12-13).
 *
 * Tex archived 29 finished project folders with 29 `move_folder` calls, one model step each, and took two and a half
 * minutes; Dev asked for one move that takes notes and folders, one or many, in one go. `manage` action `move` now
 * does. This pins:
 *
 *  1. A list of folders and notes moves in one call, one outcome line each, in order, and reads back at the new paths.
 *  2. The list is checked first: one item that cannot move (missing) moves nothing at all.
 *  3. Each item passes the ordinary write gate: a read-only grant moves none.
 *  4. A malformed list (a folder twice, one inside another, over 100, an unknown field, a list beside a single
 *     move) moves nothing.
 *  5. dry_run checks every item and changes nothing.
 *  6. A single move still works for a note (as before) and now for a folder too; `move_note` by name takes a list.
 *  7. A call that runs out of time stops starting folder moves and names each one it did not start.
 *  8. (SUPA-220) A folder list goes to the workspace object as one all-or-nothing batch after every folder's dry run;
 *     a refused batch moves none and tries none one at a time; a client naming the batch itself is refused.
 *
 * Sabotage-checked (2026-12-13): handing each item straight to its handler past `callToolForSession` fails 3;
 * skipping the check pass fails 2; dropping the overlap check fails 4; dropping the time check fails 7; dropping the `folderBatch` check in dispatch.js fails 8's client case;
 * answering the folder batch's refusal as is, after a list's notes moved (`folderBatchRefusal`), fails the mixed-list case (Dec 14).
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONTROL_PLANE_ORIGIN,
  DESCRIPTOR,
  GATEWAY_SECRET,
  PRIVACY_MANIFEST,
  S3_ENDPOINT,
  createControlPlaneStub,
  createD1Backend,
  createS3Backend,
  createWorkerCtx,
  s3Binding,
  worker,
} from "./searchProjection/fixtures.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { FOLDER_BATCH_TOOL, MOVE_ITEMS_MAX, moveItems } from "../src/tools/v2/moveItems.js";

const TOKEN = `cat_move_${"0".repeat(28)}`;
const READ_ONLY = `cat_move_ro_${"0".repeat(25)}`;
const WS = "ws_moves";
const PROJECTS = ["alpha", "beta", "gamma"];

async function setUp() {
  const s3 = createS3Backend(S3_ENDPOINT);
  const d1 = createD1Backend();
  const controlPlane = createControlPlaneStub();
  const restores = [s3.install(), d1.install(), controlPlane.install()];
  controlPlane.serveTreesFrom(null, { s3 });
  controlPlane.addWorkspace(WS, "moves", s3Binding("moves-bucket", { ...DESCRIPTOR, state: "ready" }));
  for (const [accessToken, scopes, clientId] of [
    [TOKEN, ["context:read", "context:write", "context:private"], "mcp_client_move"],
    [READ_ONLY, ["context:read", "context:private"], "mcp_client_move_ro"],
  ]) {
    await controlPlane.addGrant({ accessToken, workspaceId: WS, role: "owner", scopes, clientId, userId: "user_move" });
  }
  const bucket = s3.bucketFor("moves-bucket");
  bucket.set("privacy.md", { body: PRIVACY_MANIFEST, etag: "p0" });
  for (const name of PROJECTS) {
    bucket.set(`1-projects/${name}/brief.md`, { body: `# ${name}\n`, etag: `e-${name}-brief` });
    bucket.set(`1-projects/${name}/tasks.md`, { body: `# ${name} tasks\n`, etag: `e-${name}-tasks` });
  }
  bucket.set("0-inbox/loose.md", { body: "# Loose\n", etag: "e-loose" });
  return {
    restore: () => {
      for (const restore of restores.reverse()) restore();
      d1.close();
    },
  };
}

const ENV = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

async function call(name, args, token = TOKEN) {
  const harness = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://gateway.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    ENV,
    harness.ctx,
  );
  const body = await response.json();
  await harness.settle();
  return body.result;
}

const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");
const outcomes = (result) =>
  textOf(result)
    .split("\n")
    .filter((line) => line.startsWith("outcome: "))
    .map((line) => JSON.parse(line.slice("outcome: ".length)));
const archiving = (names) => names.map((name) => ({ source: `1-projects/${name}`, destination: `4-archive/projects/${name}` }));
/** Whether a note is at `path` itself: a read of a moved note's old path is forwarded and says its new path. */
const exists = async (path) => {
  const text = textOf(await call("fetch", { id: path }));
  return !/not found/i.test(text.split("\n")[0]) && new RegExp(`^path: ${path.replace(/[.]/g, "\\.")}$`, "m").test(text);
};

test("move takes folders and notes together and moves them in one call, one outcome line each", async () => {
  const { restore } = await setUp();
  try {
    const moves = [...archiving(PROJECTS), { source: "0-inbox/loose.md", destination: "4-archive/loose.md" }];
    const result = await call("manage", { action: "move", args: { moves } });
    assert.ok(!result.isError, textOf(result));
    assert.match(textOf(result), /^4 of 4 items moved/);
    const lines = outcomes(result);
    assert.deepEqual(
      lines.slice(0, 4).map((line) => [line.applied, line.kind, line.source]),
      moves.map((move, index) => [true, index < 3 ? "folder" : "note", move.source]),
    );
    for (const name of PROJECTS) {
      assert.match(textOf(await call("fetch", { id: `4-archive/projects/${name}/brief.md` })), new RegExp(`# ${name}`));
      assert.equal(await exists(`1-projects/${name}/brief.md`), false);
    }
    assert.match(textOf(await call("fetch", { id: "4-archive/loose.md" })), /# Loose/);
  } finally {
    restore();
  }
});

test("one item that cannot move moves none of them", async () => {
  const { restore } = await setUp();
  try {
    const moves = [...archiving(["alpha"]), { source: "1-projects/missing", destination: "4-archive/projects/missing" }];
    const result = await call("manage", { action: "move", args: { moves } });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /^nothing moved: 1 of 2 items/);
    const [alpha, missing] = outcomes(result);
    assert.equal(alpha.checked, true);
    assert.equal(missing.applied, false);
    assert.equal(await exists("1-projects/alpha/brief.md"), true);
    assert.equal(await exists("4-archive/projects/alpha/brief.md"), false);
  } finally {
    restore();
  }
});

test("each item in a move list passes the write gate: a read-only grant moves none", async () => {
  const { restore } = await setUp();
  try {
    const result = await call("manage", { action: "move", args: { moves: archiving(["alpha"]) } }, READ_ONLY);
    assert.equal(result.isError, true);
    assert.match(textOf(result), /nothing moved/);
    assert.equal(await exists("1-projects/alpha/brief.md"), true);
  } finally {
    restore();
  }
});

test("a malformed move list moves nothing", async () => {
  const { restore } = await setUp();
  try {
    const twice = await call("manage", { action: "move", args: { moves: [...archiving(["alpha"]), ...archiving(["alpha"])] } });
    assert.equal(twice.isError, true);
    assert.match(textOf(twice), /overlaps/);

    const nested = await call("manage", {
      action: "move",
      args: { moves: [...archiving(["alpha"]), { source: "1-projects/alpha/brief.md", destination: "4-archive/brief.md" }] },
    });
    assert.equal(nested.isError, true);
    assert.match(textOf(nested), /overlaps/);

    const many = Array.from({ length: MOVE_ITEMS_MAX + 1 }, (_, index) => ({ source: `1-projects/p${index}`, destination: `4-archive/p${index}` }));
    const tooMany = await call("manage", { action: "move", args: { moves: many } });
    assert.equal(tooMany.isError, true);
    assert.match(textOf(tooMany), /at most 100/);

    const extra = await call("manage", { action: "move", args: { moves: [{ ...archiving(["alpha"])[0], destination_context: "@other" }] } });
    assert.equal(extra.isError, true);

    const both = await call("manage", { action: "move", args: { ...archiving(["beta"])[0], moves: archiving(["alpha"]) } });
    assert.equal(both.isError, true);
    assert.equal(await exists("1-projects/alpha/brief.md"), true);
    assert.equal(await exists("1-projects/beta/brief.md"), true);
  } finally {
    restore();
  }
});

test("move dry_run checks every item and changes nothing", async () => {
  const { restore } = await setUp();
  try {
    const moves = [...archiving(PROJECTS), { source: "0-inbox/loose.md", destination: "4-archive/loose.md" }];
    const result = await call("manage", { action: "move", args: { moves, dry_run: true } });
    assert.ok(!result.isError, textOf(result));
    assert.match(textOf(result), /^all 4 items can move \(dry run/);
    for (const name of PROJECTS) assert.equal(await exists(`1-projects/${name}/brief.md`), true);
    assert.equal(await exists("0-inbox/loose.md"), true);
  } finally {
    restore();
  }
});

test("a single move still moves a note, and now a folder", async () => {
  const { restore } = await setUp();
  try {
    const note = await call("manage", { action: "move", args: { source: "0-inbox/loose.md", destination: "0-inbox/kept.md" } });
    assert.ok(!note.isError, textOf(note));
    assert.match(textOf(await call("fetch", { id: "0-inbox/kept.md" })), /# Loose/);
    const folder = await call("manage", { action: "move", args: { source: "1-projects/beta", destination: "4-archive/projects/beta" } });
    assert.ok(!folder.isError, textOf(folder));
    assert.match(textOf(await call("fetch", { id: "4-archive/projects/beta/brief.md" })), /# beta/);
  } finally {
    restore();
  }
});

test("a client that learned move_note by name moves a list with it too", async () => {
  const { restore } = await setUp();
  try {
    const result = await call("move_note", { moves: archiving(["gamma"]) });
    assert.ok(!result.isError, textOf(result));
    assert.match(textOf(result), /^1 of 1 items moved/);
    assert.equal(await exists("4-archive/projects/gamma/brief.md"), true);
  } finally {
    restore();
  }
});

test("a move list out of time names the folders it did not start, and starts no more", async () => {
  let clock = 0;
  const moves = Array.from({ length: 10 }, (_, index) => ({ source: `p/${index}`, destination: `a/${index}` }));
  const started = [];
  const result = await moveItems({ moves }, async (tool, one) => {
    // A workspace whose object does not take the list: the folders move one at a time, on the clock.
    if (tool === FOLDER_BATCH_TOOL) return { content: [{ type: "text", text: "not batched" }], batched: false };
    assert.equal(tool, "move_folder");
    if (one.dry_run) return { content: [{ type: "text", text: "plan" }] };
    started.push(one.source);
    clock += 1000;
    return { content: [{ type: "text", text: `moved ${one.source}` }] };
  }, { budgetMs: 2500, now: () => clock });
  const notStarted = outcomes(result).filter((line) => line.error === "NOT_STARTED");
  assert.equal(started.length, 3);
  assert.equal(started.length + notStarted.length, 10);
  assert.deepEqual(started, moves.slice(0, 3).map((move) => move.source));
});

// SUPA-220: a list's folders go to the workspace object as one all-or-nothing transaction when it takes them.
const FOLDERS = Array.from({ length: 4 }, (_, index) => ({ source: `p/${index}`, destination: `a/${index}` }));

test("a folder list the object takes moves in one batch call after every folder's dry run, never one move_folder each", async () => {
  const asked = [];
  const result = await moveItems({ moves: FOLDERS }, async (tool, one) => {
    asked.push(one.dry_run ? `check ${one.source}` : tool);
    if (one.dry_run) return { content: [{ type: "text", text: "plan" }] };
    assert.equal(tool, FOLDER_BATCH_TOOL);
    assert.deepEqual(one.moves, FOLDERS);
    return { content: [{ type: "text", text: "moved folders: 4" }] };
  });
  assert.deepEqual(asked, [...FOLDERS.map((move) => `check ${move.source}`), FOLDER_BATCH_TOOL]);
  assert.match(textOf(result), /^4 of 4 items moved/);
  assert.ok(outcomes(result).every((line) => line.applied === true));
});

test("a folder list the object refuses moves none of the folders, and none is tried one at a time", async () => {
  const asked = [];
  const result = await moveItems({ moves: FOLDERS }, async (tool, one) => {
    if (one.dry_run) return { content: [{ type: "text", text: "plan" }] };
    asked.push(tool);
    return { content: [{ type: "text", text: "nothing was moved: p/2 was refused (conflict: destination already exists)" }], isError: true };
  });
  assert.deepEqual(asked, [FOLDER_BATCH_TOOL]);
  assert.equal(result.isError, true);
  assert.ok(outcomes(result).every((line) => line.applied === false && /p\/2 was refused/.test(line.message)));
});

test("a client cannot call the folder batch itself: unknown, and nothing moves", async () => {
  const { restore } = await setUp();
  try {
    for (const [name, args] of [
      [FOLDER_BATCH_TOOL, { moves: archiving(PROJECTS) }],
      ["manage", { action: FOLDER_BATCH_TOOL, args: { moves: archiving(PROJECTS) } }],
    ]) {
      const result = await call(name, args);
      assert.equal(result?.isError, true, textOf(result));
    }
    assert.equal(await exists("1-projects/alpha/brief.md"), true);
  } finally {
    restore();
  }
});

// Bug Basher's QA (t_o45j). Gap 1: a mixed list is two transactions, notes then folders; when the folder batch is
// refused after the notes moved, no folder line may say "nothing was moved". Gap 2: a folder batch answered "could not
// confirm" (it threw, perhaps after committing) is never followed by one move_folder per folder.
const MIXED = [{ source: "n/1.md", destination: "m/1.md" }, ...FOLDERS.slice(0, 2)];

test("a mixed list whose folder batch is refused after its notes moved says so on every folder line", async () => {
  const asked = [];
  const result = await moveItems({ moves: MIXED }, async (tool, one) => {
    if (one.dry_run) return { content: [{ type: "text", text: "plan" }] };
    asked.push(tool);
    if (tool === "move_notes") return { content: [{ type: "text", text: "moved notes: 1\n- n/1.md → m/1.md" }] };
    return { content: [{ type: "text", text: "nothing was moved: p/1 was refused (conflict: destination already exists); fix or drop it and send the list again" }], isError: true };
  });
  assert.deepEqual(asked, ["move_notes", FOLDER_BATCH_TOOL]);
  assert.match(textOf(result), /^1 of 3 items moved/);
  const [note, ...folders] = outcomes(result);
  assert.equal(note.applied, true);
  for (const line of folders) {
    assert.equal(line.applied, false);
    assert.doesNotMatch(line.message, /^nothing was moved/);
    assert.match(line.message, /^no folder was moved, but this list's notes were: p\/1 was refused/);
  }
});

test("a folder list whose batch could not be confirmed tries no folder one at a time", async () => {
  const asked = [];
  const result = await moveItems({ moves: FOLDERS }, async (tool, one) => {
    if (one.dry_run) return { content: [{ type: "text", text: "plan" }] };
    asked.push(tool);
    return { content: [{ type: "text", text: "could not confirm the move: the workspace did not answer, and it may already have moved the whole list; re-read the sources before retrying" }], isError: true };
  });
  assert.deepEqual(asked, [FOLDER_BATCH_TOOL]);
  assert.ok(outcomes(result).every((line) => line.applied === false && /^could not confirm/.test(line.message)));
});
