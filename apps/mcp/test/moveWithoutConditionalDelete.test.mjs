/**
 * Moving and archiving a note whatever its workspace's bucket can enforce.
 *
 * ## WHY THIS SUITE EXISTS
 *
 * A move used to be copy-then-delete in the bucket, and R2 does not enforce
 * `If-Match` on DELETE, so the gateway claimed the source with a conditional
 * write first and refused a bucket that could enforce neither. A workspace's
 * notes live in its own object now (decided by the owner, 2026-11-01), where a
 * move changes the note's row and never copies its text. What the old guard
 * protected is still owed, and is what is asked here:
 *
 *  1. a single note moves, and the source is really gone rather than left
 *     behind as a duplicate;
 *  2. a stale etag refuses, the source survives, and no destination is made;
 *  3. an edit that lands while a move or an archive is under way is never
 *     lost: the note arrives with the editor's text;
 *  4. a bucket that enforces no conditional at all makes no difference, since
 *     it holds only the backup copy;
 *  5. a folder of thousands moves whole, in one step, with no job left behind.
 *
 * Every value here is obviously fake. This repository is public.
 */

import { notesOnObjects, objectsAnswering } from "./objectHomes.mjs";
import worker from "../src/index.js";
import {
  CONTROL_PLANE_ORIGIN,
  GATEWAY_SECRET,
  createControlPlaneStub,
  createS3Backend,
} from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { approving } from "./egressApproval.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-move-fallback.test";

/** Owner of the R2-like workspace, and owner of the second one too. */
const TOKEN_OWNER = `cat_movefb_owner_${"0".repeat(24)}`;
/** Owner of a workspace whose backend enforces nothing at all. */
const TOKEN_UNSAFE = `cat_movefb_unsafe_${"0".repeat(23)}`;

const PRIVACY_MANIFEST =
  "---\nrole: privacy-manifest\n---\n\n" +
  "<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\n" +
  "folder_defaults:\n  1-projects: team\n  4-archive: private\n\nnote_overrides:\n  # none\n```\n\n" +
  "<!-- END BRAIN PRIVACY RULES -->\n";

/**
 * A binding whose declared capabilities are the caller's to choose.
 *
 * The default is production's own answer for managed R2: conditional writes and
 * creates enforced, conditional delete not, and no server-side copy — so the
 * move path under test also exercises the read-and-write copy fallback rather
 * than the cheap same-store one.
 */
function binding(bucket, key, capabilities = {}) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: `AKIAEXAMPLEEXAMPLE${key}`,
    secretAccessKey: `wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLE${key}`,
    forcePathStyle: true,
    capabilities: {
      conditionalWrite: true,
      conditionalCreate: true,
      conditionalDelete: false,
      serverSideCopy: false,
      ...capabilities,
    },
    status: "active",
  };
}

/** Each person's own app, which approves what the gate holds (`egressApproval.mjs`). */
const CONSOLE_OWNER = `cat_movefb_console_${"0".repeat(22)}`;
const CONSOLE_UNSAFE = `cat_movefb_console_unsafe_${"0".repeat(15)}`;
const consoleFor = (token) => (token === TOKEN_OWNER ? CONSOLE_OWNER : token === TOKEN_UNSAFE ? CONSOLE_UNSAFE : null);

async function callTool(env, tokenValue, name, args = {}) {
  return approving(() => callToolOnce(env, tokenValue, name, args), { env, consoleToken: consoleFor(tokenValue) });
}

async function callToolOnce(env, tokenValue, name, args = {}) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenValue}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
    env,
    ctx
  );
  const text = await response.text();
  await settle();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return body?.result;
}

const textOf = (result) => result?.content?.[0]?.text || "";

export async function runMoveWithoutConditionalDeleteChecks(check) {
  const s3 = createS3Backend(S3_ENDPOINT);
  const restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  const restoreControlPlane = controlPlane.install();

  controlPlane.addWorkspace("ws_r2like", "r2like", binding("move-r2like", "AA"));
  controlPlane.addWorkspace("ws_second", "second", binding("move-second", "BB"));
  controlPlane.addWorkspace(
    "ws_unsafe",
    "unsafe",
    binding("move-unsafe", "CC", { conditionalWrite: false, conditionalCreate: false })
  );

  await controlPlane.addGrant({
    accessToken: TOKEN_OWNER,
    workspaceId: "ws_r2like",
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "mcp_client_movefb",
    userId: "user_movefb",
    alsoMemberOf: [{ workspaceId: "ws_second", role: "owner" }],
  });
  await controlPlane.addGrant({
    accessToken: CONSOLE_OWNER,
    workspaceId: "ws_r2like",
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "context_console",
    userId: "user_movefb",
    alsoMemberOf: [{ workspaceId: "ws_second", role: "owner" }],
  });
  await controlPlane.addGrant({
    accessToken: CONSOLE_UNSAFE,
    workspaceId: "ws_unsafe",
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "context_console",
    userId: "user_movefb_unsafe",
  });
  await controlPlane.addGrant({
    accessToken: TOKEN_UNSAFE,
    workspaceId: "ws_unsafe",
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "mcp_client_movefb_unsafe",
    userId: "user_movefb_unsafe",
  });

  const primary = s3.bucketFor("move-r2like");
  const second = s3.bucketFor("move-second");
  const unsafe = s3.bucketFor("move-unsafe");
  for (const [bucket, tag] of [
    [primary, "p"],
    [second, "s"],
    [unsafe, "u"],
  ]) {
    bucket.set("privacy.md", { body: PRIVACY_MANIFEST, etag: `${tag}0` });
    bucket.set("index.md", { body: "INDEX", etag: `${tag}i` });
  }

  const env = {
    CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace,
    GATEWAY_SECRET,
  };
  controlPlane.serveTreesFrom(env, { s3 });
  const homes = notesOnObjects(controlPlane, env);
  /*
    An edit that lands while a move is under way, which nothing outside the
    request can produce: it is saved the instant before the object makes the
    move, after the gateway has read everything it decides from.
  */
  let editBefore = null;
  env.WORKSPACE_STORE = objectsAnswering(env, async (op) => {
    if (editBefore === null || !/move|archive/i.test(op)) return undefined;
    const { path, body } = editBefore;
    editBefore = null;
    const { rows, objects } = homes.open("ws_r2like").store;
    const row = rows.byPath(path);
    const { etag } = await objects.put(row.storageKey, new TextEncoder().encode(body));
    rows.put([{ ...row, etag, size: body.length, uploaded: Date.now(), at: Date.now() }]);
    return undefined;
  }).WORKSPACE_STORE;

  /* ------------------------------ 1. one note ----------------------------- */

  primary.set("1-projects/plain.md", { body: "PLAIN-MARKER", etag: "p1" });
  const moved = await callTool(env, TOKEN_OWNER, "move_note", {
    source: "1-projects/plain.md",
    destination: "1-projects/renamed.md",
  });
  check(
    "a note moves on a store with no conditional delete",
    !moved?.isError && /^moved note: /.test(textOf(moved))
  );
  check(
    "...and the destination holds the bytes",
    primary.get("1-projects/renamed.md")?.body === "PLAIN-MARKER"
  );
  primary.set("1-projects/read-before-move.md", { body: "PRESERVE-HISTORY", etag: "ph1" });
  await callTool(env, TOKEN_OWNER, "read_note", { path: "1-projects/read-before-move.md" });
  const headedMove = await callTool(env, TOKEN_OWNER, "move_note", {
    source: "1-projects/read-before-move.md",
    destination: "1-projects/read-after-move.md",
  });
  check("a note with a stored collaboration head moves on conditional-write-only storage",
    !headedMove?.isError && primary.get("1-projects/read-after-move.md")?.body.startsWith("PRESERVE-HISTORY"));
  const oldSourceRead = await callTool(env, TOKEN_OWNER, "read_note", {
    path: "1-projects/plain.md",
  });
  check(
    "...and the old source forwards to the one live destination rather than becoming a duplicate",
    !oldSourceRead?.isError &&
      textOf(oldSourceRead).includes("path: 1-projects/renamed.md") &&
      textOf(oldSourceRead).includes("moved_from: 1-projects/plain.md")
  );
  check(
    "...and a same-workspace move writes no trash copy, because the destination is one",
    [...primary.keys()].every((key) => !key.startsWith(".context/trash/"))
  );

  /* --------------------------- 2. the conflict ---------------------------- */

  // A stale etag the caller supplied is refused before anything is copied, and
  // that guard predates this change. It is asserted anyway, because it is the
  // cheap half and a regression in it would look like this feature.
  primary.set("1-projects/raced.md", { body: "RACED-MARKER", etag: "p2" });
  const stale = await callTool(env, TOKEN_OWNER, "move_note", {
    source: "1-projects/raced.md",
    destination: "1-projects/raced-moved.md",
    expected_source_etag: "an-etag-nobody-has",
  });
  check("a stale etag the caller passed still refuses the move", stale?.isError === true);
  check(
    "...and the source survives untouched",
    primary.get("1-projects/raced.md")?.body === "RACED-MARKER"
  );
  check(
    "...and no destination was created",
    primary.get("1-projects/raced-moved.md") === undefined
  );

  /*
    THE RACE, AND THE ONLY WAY TO STAGE IT. An etag the caller passed is checked
    first. The dangerous edit is the one that lands after the gateway has read
    the source and before the move is made: a move that carried the text it read
    would deliver the OLD bytes and report success over the editor's work.
  */
  primary.set("1-projects/inflight.md", { body: "INFLIGHT-ORIGINAL", etag: "p9" });
  editBefore = { path: "1-projects/inflight.md", body: "INFLIGHT-EDIT" };
  const inflight = await callTool(env, TOKEN_OWNER, "move_note", {
    source: "1-projects/inflight.md",
    destination: "1-projects/inflight-moved.md",
  });
  const inflightRead = textOf(await callTool(env, TOKEN_OWNER, "read_note", { path: "1-projects/inflight-moved.md" }));
  check("an edit that lands mid-move is carried by the move, not lost to it",
    editBefore === null && !inflight?.isError && inflightRead.includes("INFLIGHT-EDIT"));
  check("...and there is one note, not two", primary.get("1-projects/inflight.md") === undefined);

  /* --------------------- 3. neither conditional at all -------------------- */

  unsafe.set("1-projects/kept.md", { body: "KEPT-MARKER", etag: "u1" });
  const onUnsafe = await callTool(env, TOKEN_UNSAFE, "move_note", {
    source: "1-projects/kept.md",
    destination: "1-projects/kept-moved.md",
  });
  check("a bucket enforcing neither conditional moves a note the same way, since it holds only the backup", !onUnsafe?.isError);
  check("...with every byte, and once",
    unsafe.get("1-projects/kept-moved.md")?.body === "KEPT-MARKER" && unsafe.get("1-projects/kept.md") === undefined);

  /* ------------------------ 4. archive is a move too ---------------------- */

  primary.set("1-projects/retiring.md", { body: "RETIRING-MARKER", etag: "pa1" });
  const archived = await callTool(env, TOKEN_OWNER, "archive_note", {
    path: "1-projects/retiring.md",
  });
  check("a note archives on a store with no conditional delete", !archived?.isError);
  const archivedPath = /→ (\S+)/.exec(textOf(archived))?.[1];
  const oldArchiveSource = await callTool(env, TOKEN_OWNER, "read_note", {
    path: "1-projects/retiring.md",
  });
  check(
    "...and the old source forwards to the archived identity",
    typeof archivedPath === "string" &&
      textOf(oldArchiveSource).includes(`path: ${archivedPath}`) &&
      textOf(oldArchiveSource).includes("moved_from: 1-projects/retiring.md"),
  );
  check(
    "...with the bytes under the archive this context declares",
    [...primary.keys()].some(
      (key) => key.startsWith("4-archive/") && primary.get(key)?.body === "RETIRING-MARKER"
    )
  );

  primary.set("1-projects/edited-while-archiving.md", { body: "ARCH-ORIGINAL", etag: "pa2" });
  editBefore = { path: "1-projects/edited-while-archiving.md", body: "ARCH-EDIT" };
  const archiveRaced = await callTool(env, TOKEN_OWNER, "archive_note", {
    path: "1-projects/edited-while-archiving.md",
  });
  const racedTo = /→ (\S+)/.exec(textOf(archiveRaced))?.[1];
  check("an edit landing mid-archive is in the archived note rather than lost",
    editBefore === null && !archiveRaced?.isError && racedTo !== undefined &&
      textOf(await callTool(env, TOKEN_OWNER, "read_note", { path: racedTo })).includes("ARCH-EDIT"));
  check("...and there is one note, not two", primary.get("1-projects/edited-while-archiving.md") === undefined);

  /* -------------------------- 5. thousands of them ------------------------ */

  const BULK = 1200;
  for (let n = 0; n < BULK; n += 1) {
    primary.set(`3-teams/big/note-${String(n).padStart(4, "0")}.md`, {
      body: `BULK-${n}`,
      etag: `b${n}`,
    });
  }
  const folder = await callTool(env, TOKEN_OWNER, "move_folder", {
    source: "3-teams/big",
    destination: "3-teams/moved",
  });
  const keys = [...primary.keys()];
  check(
    "a folder of thousands moves whole, in one step",
    !folder?.isError &&
      keys.filter((key) => key.startsWith("3-teams/moved/")).length === BULK &&
      !keys.some((key) => key.startsWith("3-teams/big/"))
  );
  check("...each note with its own text, and no job left to finish",
    primary.get("3-teams/moved/note-0777.md")?.body === "BULK-777" && !keys.some((key) => key.startsWith(".context/moves/")));
  restoreControlPlane();
  restoreS3();
}
