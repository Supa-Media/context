/**
 * A folder move must not publish what it moves, at any size.
 *
 * ## WHY THIS SUITE EXISTS
 *
 * `move_folder` once had two implementations, chosen by size, and only the
 * small one worked out what each note may be seen as at the new place. A note
 * that is private only because an ancestor that is not moving says so carries
 * no rule of its own, so the large one landed it on the destination folder's
 * rule: the same notes stayed private in a small folder and were published in
 * a big one, and the owner was told the move had worked either way.
 *
 * The workspace's own object makes every folder move now, in one step
 * (decided by the owner, 2026-11-01), so there is one rule to hold at every
 * size. What is proved here:
 *
 *  1. a folder of hundreds of notes, private only by inheritance, moved into a
 *     team folder publishes none of them;
 *  2. a small folder answers the same;
 *  3. a note's own `team` exception still survives the move, so nothing the
 *     owner deliberately widened is narrowed;
 *  4. a folder only a group could see is not opened to the workspace;
 *  5. the links that follow a move never name a path their reader may not see.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import { repairLinks } from "./moveLinks.helpers.mjs";
import { workspaceClient } from "../src/workspaceStore/api.js";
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

const S3_ENDPOINT = "https://s3.example-bulk-visibility.test";

const TOKEN_OWNER = `cat_bulkvis_owner_${"0".repeat(23)}`;
const TOKEN_TEAM = `cat_bulkvis_team_${"0".repeat(24)}`;

/*
  `2-areas` is private and `1-projects` is team. Neither `2-areas/deep` nor any
  note under it is named anywhere — that absence is the whole point: the notes
  are private by the longest matching prefix and by nothing else.
*/
const PRIVACY_MANIFEST =
  "---\nrole: privacy-manifest\n---\n\n" +
  "<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\n" +
  "folder_defaults:\n  1-projects: team\n  2-areas: private\n\n" +
  "note_overrides:\n  # none\n```\n\n" +
  "<!-- END BRAIN PRIVACY RULES -->\n";

function binding(bucket, key) {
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
    },
    status: "active",
  };
}

/** The owner's own app, which approves what the gate holds (`egressApproval.mjs`). */
const CONSOLE_OWNER = `cat_bulkvis_console_${"0".repeat(21)}`;

async function callTool(env, tokenValue, name, args = {}) {
  return approving(() => callToolOnce(env, tokenValue, name, args), {
    env,
    consoleToken: tokenValue === TOKEN_OWNER ? CONSOLE_OWNER : null,
  });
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

export async function runBulkFolderMoveVisibilityChecks(check) {
  const s3 = createS3Backend(S3_ENDPOINT);
  const restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  const restoreControlPlane = controlPlane.install();

  controlPlane.addWorkspace("ws_bulkvis", "bulkvis", binding("bulk-visibility", "AA"));
  await controlPlane.addGrant({
    accessToken: TOKEN_OWNER,
    workspaceId: "ws_bulkvis",
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "mcp_client_bulkvis",
    userId: "user_bulkvis",
  });
  await controlPlane.addGrant({
    accessToken: CONSOLE_OWNER,
    workspaceId: "ws_bulkvis",
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "context_console",
    userId: "user_bulkvis",
  });
  await controlPlane.addGrant({
    accessToken: TOKEN_TEAM,
    workspaceId: "ws_bulkvis",
    role: "member",
    scopes: ["context:read"],
    clientId: "mcp_client_bulkvis_team",
    userId: "user_bulkvis_team",
  });

  const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, CONTEXT_MOVE_LOG: "on" };
  controlPlane.serveTreesFrom(env, { s3 });
  const homes = notesOnObjects(controlPlane, env);

  const primary = s3.bucketFor("bulk-visibility");
  primary.set("privacy.md", { body: PRIVACY_MANIFEST, etag: "pm1" });

  /* ---------- 1. over the threshold, private only by inheritance ---------- */

  const BULK = 600;
  for (let n = 0; n < BULK; n += 1) {
    primary.set(`2-areas/deep/note-${String(n).padStart(4, "0")}.md`, {
      body: `SECRET-${n}`,
      etag: `d${n}`,
    });
  }
  const witness = "2-areas/deep/note-0000.md";
  const moved = "1-projects/deep/note-0000.md";

  const beforeTeam = await callTool(env, TOKEN_TEAM, "read_note", { path: witness });
  check(
    "a note private only by its folder's rule is not readable by a team connection",
    textOf(beforeTeam).includes("not found")
  );

  const bulk = await callTool(env, TOKEN_OWNER, "move_folder", {
    source: "2-areas/deep",
    destination: "1-projects/deep",
  });
  check("a folder of hundreds moves, every note of it",
    !bulk?.isError && [...primary.keys()].filter((key) => key.startsWith("1-projects/deep/")).length === BULK);
  const open = [];
  for (const n of [0, 1, 299, 598, 599]) {
    const note = `1-projects/deep/note-${String(n).padStart(4, "0")}.md`;
    if (!textOf(await callTool(env, TOKEN_TEAM, "read_note", { path: note })).includes("not found")) open.push(note);
  }
  check("THE ROW: a bulk move into a team folder publishes nothing it moved",
    open.length === 0 && textOf(await callTool(env, TOKEN_TEAM, "read_note", { path: witness })).includes("not found"));
  const teamLists = textOf(await callTool(env, TOKEN_TEAM, "list_notes", { prefix: "1-projects/" }));
  check("...nor names it in a listing", !teamLists.includes("note-0000"));
  check("...and the owner still reads each one, where it went",
    /^visibility: private$/m.test(textOf(await callTool(env, TOKEN_OWNER, "read_note", { path: moved }))));

  /* ---------------- 2. the small path, for the same shape ----------------- */

  for (let n = 0; n < 3; n += 1) {
    primary.set(`2-areas/small/note-${n}.md`, { body: `SMALL-${n}`, etag: `s${n}` });
  }
  await callTool(env, TOKEN_OWNER, "read_note", { path: "2-areas/small/note-0.md" });
  const small = await callTool(env, TOKEN_OWNER, "move_folder", {
    source: "2-areas/small",
    destination: "1-projects/small",
  });
  check("a folder under the threshold moves directly", !small?.isError);
  check("a note read before its folder moved is the same note after, and its old place forwards to it",
    textOf(await callTool(env, TOKEN_OWNER, "read_note", { path: "2-areas/small/note-0.md" })).includes("path: 1-projects/small/note-0.md"));
  const smallTeam = await callTool(env, TOKEN_TEAM, "read_note", {
    path: "1-projects/small/note-0.md",
  });
  check(
    "...and a small folder answers the same: its notes stay private",
    textOf(smallTeam).includes("not found")
  );

  /* ------------- 3. a deliberate team exception still survives ------------ */

  primary.set("2-areas/shared/note-0.md", { body: "SHARED-0", etag: "x0" });
  // `confirm_team_publish` is required, and that refusal is the product
  // working: publishing a private note is a decision, not a parameter. The
  // first draft of this fixture left it out, read the refusal as a move
  // defect, and would have filed a second row against correct code.
  const setVis = await callTool(env, TOKEN_OWNER, "set_visibility", {
    path: "2-areas/shared/note-0.md",
    visibility: "team",
    confirm_team_publish: true,
  });
  check("the owner can deliberately publish one note", !setVis?.isError);
  const sharedMove = await callTool(env, TOKEN_OWNER, "move_folder", {
    source: "2-areas/shared",
    destination: "1-projects/shared",
  });
  check("a folder holding a deliberately shared note moves", !sharedMove?.isError);
  const sharedTeam = await callTool(env, TOKEN_TEAM, "read_note", {
    path: "1-projects/shared/note-0.md",
  });

  check(
    "...and the owner's own team exception is NOT narrowed by the fix",
    textOf(sharedTeam).includes("SHARED-0")
  );

  /* --------------- 4. a group folder is not opened to everybody --------- */

  /*
    `2-areas/circle/inner` declares nothing: it is the group's by inheritance
    from `2-areas/circle`, which stays where it is. Landing on the team folder's
    rule would open it to the whole workspace, so what moves is held to its
    owners (`src/privacy/landing.js`).
  */
  const GROUP_BULK = 60;
  for (let n = 0; n < GROUP_BULK; n += 1) {
    primary.set(`2-areas/circle/inner/note-${String(n).padStart(4, "0")}.md`, {
      body: `CIRCLE-${n}`,
      etag: `c${n}`,
    });
  }
  await homes.closeTo("ws_bulkvis", "2-areas/circle", [{ kind: "group", id: "bulkvis-circle", role: "view" }]);
  const groupMove = await callTool(env, TOKEN_OWNER, "move_folder", {
    source: "2-areas/circle/inner",
    destination: "1-projects/circle",
  });
  check("a group-held folder moves", !groupMove?.isError);
  const groupNotes = [];
  for (let n = 0; n < GROUP_BULK; n += 1) {
    const read = textOf(
      await callTool(env, TOKEN_OWNER, "read_note", { path: `1-projects/circle/note-${String(n).padStart(4, "0")}.md` }),
    );
    groupNotes.push(read.match(/^visibility: (\S+)$/m)?.[1]);
  }
  check(
    "...and not one of its notes lands at the team folder's tier",
    groupNotes.length === GROUP_BULK && groupNotes.every((value) => value === "private")
  );
  check(
    "...and a team connection still cannot read it",
    textOf(
      await callTool(env, TOKEN_TEAM, "read_note", { path: "1-projects/circle/note-0000.md" })
    ).includes("not found")
  );

  /* ---- 5. a move must not publish the PATH of what it moves ------------- */

  /*
    The privacy engine answers `not found` for the moved note. The repair that
    follows a move then writes the note's new path into the notes that linked to
    it, and those keep their own, wider visibility: unchecked, a team reader who
    is refused the note is handed its path by a note they may read. The last
    check is the positive control, since a repair that did nothing would name no
    path either.
  */

  primary.set("1-projects/linkhub/hub.md", {
    body: "# Hub\n\nPrivate-bound: [[1-projects/linkhub/secret-topic]]\n" +
      "Group-bound: [[1-projects/linkhub/circle-topic]]\n" +
      "Stays in team: [[1-projects/linkhub/open-topic]]\n",
    etag: "lh1",
  });
  for (const name of ["secret-topic", "circle-topic", "open-topic"]) {
    primary.set(`1-projects/linkhub/${name}.md`, { body: `BODY-${name}`, etag: `lt-${name}` });
  }

  check(
    "the hub and its three targets all start readable by a team connection",
    textOf(await callTool(env, TOKEN_TEAM, "read_note", { path: "1-projects/linkhub/hub.md" })).includes("Hub") &&
      textOf(await callTool(env, TOKEN_TEAM, "read_note", { path: "1-projects/linkhub/secret-topic.md" }))
        .includes("BODY-secret-topic"),
  );

  // Into `2-areas` (private), into `2-areas/circle` (@bulkvis-circle, by its
  // folder rule), and within `1-projects` (team) — one referrer, three fates.
  for (const [from, to] of [
    ["1-projects/linkhub/secret-topic.md", "2-areas/vault/secret-topic.md"],
    ["1-projects/linkhub/circle-topic.md", "2-areas/circle/circle-topic.md"],
    ["1-projects/linkhub/open-topic.md", "1-projects/open/open-topic.md"],
  ]) {
    const moved = await callTool(env, TOKEN_OWNER, "move_note", { source: from, destination: to });
    check(`${from} moves to ${to}`, !moved?.isError);
  }

  const raw = homes.open("ws_bulkvis").store;
  const mirrored = () => raw.mirror.drop(raw.mirror.pending(5000).map((change) => change.seq));
  mirrored();
  await repairLinks({ client: workspaceClient(env, "ws_bulkvis"), raw, mirrored });

  const hubAsTeam = textOf(await callTool(env, TOKEN_TEAM, "read_note", { path: "1-projects/linkhub/hub.md" }));

  check(
    "a team reader is refused the moved note itself",
    textOf(await callTool(env, TOKEN_TEAM, "read_note", { path: "2-areas/vault/secret-topic.md" }))
      .includes("not found"),
  );
  check(
    "...and the referring note it CAN read does not name that private path",
    hubAsTeam.includes("# Hub") && !hubAsTeam.includes("2-areas/vault"),
  );
  check(
    "...nor the path of one moved into a group it is not in",
    hubAsTeam.includes("# Hub") && !hubAsTeam.includes("2-areas/circle/circle-topic"),
  );
  check(
    "POSITIVE CONTROL: a move within team visibility still rewrites the link",
    hubAsTeam.includes("1-projects/open/open-topic"),
  );
  restoreS3();
  restoreControlPlane();
}
