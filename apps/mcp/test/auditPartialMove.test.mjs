/**
 * A MOVE IS WHOLE OR IT IS NOTHING, AND A MOVE THAT HAPPENED IS ONE ROW.
 *
 * CLAUDE.md: *"Audit records the acting identity, not just the scope."* The point of the trail is that a person can
 * account for what happened in their own notes.
 *
 * Until 2027-01-01 the batch doors copied every destination and retired the sources one at a time, so a race could
 * leave a batch half moved, and this file held the row such a batch owed. A batch and a folder are now one step in the
 * workspace's object: a source that changed since the caller read it stops the whole batch, nothing has moved, and no
 * row is owed.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import worker from "../src/index.js";
import {
  CONTROL_PLANE_ORIGIN,
  GATEWAY_SECRET,
  createControlPlaneStub,
  createS3Backend,
} from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-audit-partial.test";
const TOKEN_OWNER = `cat_auditpart_own_${"0".repeat(22)}`;
const TOKEN_TEAM = `cat_auditpart_team_${"0".repeat(21)}`;

const PRIVACY_MANIFEST =
  "---\nrole: privacy-manifest\n---\n\n" +
  "<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\n" +
  "folder_defaults:\n  1-projects: team\n  3-resources: team\n  2-areas: private\n\n" +
  "note_overrides:\n  # none\n```\n\n" +
  "<!-- END BRAIN PRIVACY RULES -->\n";

function binding(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLEAP",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEAP",
    forcePathStyle: true,
    capabilities: {
      conditionalWrite: true,
      conditionalCreate: true,
      // Verified write/create stores expose conditional retirement through the
      // logical-delete wrapper, even when the physical provider has DELETE.
      conditionalDelete: true,
      serverSideCopy: false,
    },
    status: "active",
  };
}

async function callTool(env, name, args = {}, token = TOKEN_OWNER) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
    env,
    ctx,
  );
  const text = await response.text();
  await settle();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return body?.result?.content?.[0]?.text || "";
}

export async function runAuditPartialMoveChecks(check) {
  const s3 = createS3Backend(S3_ENDPOINT);
  const restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  const restoreControlPlane = controlPlane.install();

  controlPlane.addWorkspace("ws_auditpart", "auditpart", binding("audit-partial"));
  await controlPlane.addGrant({
    accessToken: TOKEN_OWNER,
    workspaceId: "ws_auditpart",
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "mcp_client_auditpart",
    userId: "user_auditpart",
  });
  // A team connection, for the half of this that is about who may READ the row
  // the fix adds. No `context:private`.
  await controlPlane.addGrant({
    accessToken: TOKEN_TEAM,
    workspaceId: "ws_auditpart",
    role: "member",
    scopes: ["context:read"],
    clientId: "mcp_client_auditpart_team",
    userId: "user_auditpart_team",
  });

  const bucket = s3.bucketFor("audit-partial");
  const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

  controlPlane.serveTreesFrom(env, { s3 });
  notesOnObjects(controlPlane, env);

  const seed = (path, body) => bucket.set(path, { body, etag: `seed-${path}` });
  /** One move of a batch, from the version the caller read. */
  const move = async (source, destination) => ({
    source,
    destination,
    expected_source_etag: (await callTool(env, "read_note", { path: source })).match(/etag: (\S+)/)?.[1],
  });
  const auditKeys = () => [...bucket.keys()].filter((key) => key.startsWith(".context/audit/"));
  // The gateway puts the row as a JSON string; the fake keeps whatever it was
  // given, so read both shapes rather than assuming one.
  const bodyText = (body) =>
    typeof body === "string" ? body : new TextDecoder().decode(body);
  const auditRows = () =>
    auditKeys()
      .sort()
      .map((key) => JSON.parse(bodyText(bucket.get(key).body)));
  const since = (before) => auditRows().slice(before);

  try {
    seed("privacy.md", PRIVACY_MANIFEST);
    seed("1-projects/alpha.md", "# Alpha\n");
    seed("1-projects/beta.md", "# Beta\n");

    /* -- 1. the control: a batch that fully applies records one row --------- */
    const beforeWhole = auditRows().length;
    const whole = await callTool(env, "move_notes", {
      moves: [
        await move("1-projects/alpha.md", "3-resources/alpha.md"),
        await move("1-projects/beta.md", "3-resources/beta.md"),
      ],
    });
    check("a batch move that applies in full is reported as moved", /moved notes: 2/.test(whole));
    const wholeRows = since(beforeWhole).filter((row) => row.action === "move_notes");
    check("...and writes exactly one audit row", wholeRows.length === 1);
    check(
      "...naming the acting identity, not only the tier",
      wholeRows[0]?.actor_user_id === "user_auditpart" &&
        wholeRows[0]?.actor_client_id === "mcp_client_auditpart",
    );

    /* -- 2. a source that changed after it was read stops the batch -------- */
    seed("1-projects/gamma.md", "# Gamma\n");
    seed("1-projects/delta.md", "# Delta\n");
    const stale = [await move("1-projects/gamma.md", "3-resources/gamma.md"), await move("1-projects/delta.md", "3-resources/delta.md")];
    bucket.set("1-projects/delta.md", { body: "# Delta\n\nConcurrent edit\n", etag: "seed-delta-edited" });
    const beforeStale = auditRows().length;
    const stopped = await callTool(env, "move_notes", { moves: stale });
    check("a batch holding a note that changed since it was read is a conflict", /conflict/.test(stopped));
    check(
      "...and none of it moved, the unchanged note included",
      bucket.has("1-projects/gamma.md") && bucket.has("1-projects/delta.md") &&
        !bucket.has("3-resources/gamma.md") && !bucket.has("3-resources/delta.md") &&
        /not found/.test(await callTool(env, "read_note", { path: "3-resources/gamma.md" })),
    );
    check("...and no row is written, because nothing changed", since(beforeStale).filter((row) => row.action === "move_notes").length === 0);
    const beforeAgain = auditRows().length;
    await callTool(env, "move_notes", { moves: [await move("1-projects/gamma.md", "3-resources/gamma.md"), await move("1-projects/delta.md", "3-resources/delta.md")] });
    const againRows = since(beforeAgain).filter((row) => row.action === "move_notes");
    check(
      "the same batch read again moves whole, in one row naming both notes and who moved them",
      againRows.length === 1 && againRows[0].actor_user_id === "user_auditpart" && againRows[0].details?.partial !== true &&
        ["1-projects/gamma.md", "3-resources/gamma.md", "1-projects/delta.md", "3-resources/delta.md"].every((path) => againRows[0].paths.includes(path)),
    );

    /* -- 3. a folder is one step too --------------------------------------- */
    seed("1-projects/team/one.md", "# One\n");
    seed("1-projects/team/two.md", "# Two\n");
    const beforeFolder = auditRows().length;
    const folder = await callTool(env, "move_folder", { source: "1-projects/team", destination: "3-resources/team" });
    check(
      "a folder moves with every note in it",
      /moved folder/.test(folder) && bucket.has("3-resources/team/one.md") && bucket.has("3-resources/team/two.md") &&
        !bucket.has("1-projects/team/one.md") && !bucket.has("1-projects/team/two.md"),
    );
    const folderRows = since(beforeFolder).filter((row) => row.action === "move_folder");
    check("...and there is one row for it, with the acting identity", folderRows.length === 1 && folderRows[0].actor_user_id === "user_auditpart");

    /* -- 4. the row is itself a disclosure surface ------------------------- */
    //
    // `list_changes` shows a team connection only the rows whose
    // `team_visible` was TRUE when they were written, and anything without the
    // flag fails closed. A row that omitted the flag would be safe and wrong in
    // a quieter way (from the object's first moves to 2027-01-01 none of a
    // team's moves reached its own trail), and one that set it carelessly would
    // publish a private path. Both directions, measured.
    const teamSees = await callTool(env, "list_changes", { limit: 50 }, TOKEN_TEAM);
    check(
      "a team connection sees the move of team notes",
      teamSees.includes("3-resources/gamma.md"),
    );

    seed("1-projects/zeta.md", "# Zeta\n");
    seed("1-projects/eta.md", "# Eta\n");
    await callTool(env, "move_notes", {
      moves: [
        await move("1-projects/zeta.md", "2-areas/zeta.md"),
        await move("1-projects/eta.md", "2-areas/eta.md"),
      ],
    });
    const afterPrivate = await callTool(env, "list_changes", { limit: 50 }, TOKEN_TEAM);
    check(
      "...and never the one whose destinations are private",
      !afterPrivate.includes("2-areas/zeta.md") && !afterPrivate.includes("2-areas/eta.md"),
    );
    check(
      "...while the owner sees both",
      (await callTool(env, "list_changes", { limit: 50 })).includes("2-areas/zeta.md"),
    );

    /* -- 5. the two standing rules about the trail itself ------------------ */
    //
    // Leakage, and integrity. Both are one line of code away from being false
    // and neither had a check of its own at this door.
    const SECRET_LINE = "quokka-ledger-0000-not-a-real-secret";
    await callTool(env, "write_note", {
      path: "1-projects/ledger.md",
      content: `# Ledger\n\n${SECRET_LINE}\n`,
      summary: "recorded the quarter",
    });
    const everyRow = JSON.stringify(auditRows());
    check(
      "no audit row carries the note's text — paths and counts, never content",
      !everyRow.includes(SECRET_LINE),
    );
    check(
      // The one caller-authored string that IS in the row, said out loud: the
      // summary is the client's own sentence for the activity feed, so it is
      // the caller's words rather than the note's, and it is bounded by the
      // same `team_visible` gate as everything else in the row.
      "...while the summary the caller wrote is there, which is what it is for",
      everyRow.includes("recorded the quarter"),
    );

    const intoTheTrail = await callTool(env, "write_note", {
      path: ".context/audit/2026-01-01T00-00-00-000Z-forged.json",
      content: "{}",
    });
    check("a caller cannot write into the audit prefix", /error|invalid|not allowed|refus/i.test(intoTheTrail));
    const viaTraversal = await callTool(env, "write_note", {
      path: "1-projects/../.context/audit/forged.json",
      content: "{}",
    });
    check("...nor reach it by traversing", /error|invalid|not allowed|refus/i.test(viaTraversal));
    check(
      "...and neither attempt landed an object there",
      !auditKeys().some((key) => key.includes("forged")),
    );

    /* -- 6. the contrast: a refusal owes no row --------------------------- */
    //
    // `move_notes` refuses a destination that already exists with different
    // content, before anything is written. Nothing changed, so nothing is
    // recorded — which is what makes the checks above about the CHANGE rather
    // than about "every error writes a row".
    seed("1-projects/epsilon.md", "# Epsilon\n");
    seed("3-resources/epsilon.md", "# Something else\n");
    const beforeRefused = auditRows().length;
    const refused = await callTool(env, "move_notes", {
      moves: [await move("1-projects/epsilon.md", "3-resources/epsilon.md")],
    });
    check("a batch refused before it writes anything is an error", /conflict/.test(refused));
    check(
      "...and writes no audit row, because nothing changed",
      since(beforeRefused).filter((row) => row.action === "move_notes").length === 0,
    );
    check(
      "...and left the source where it was",
      bucket.has("1-projects/epsilon.md"),
    );
  } finally {
    restoreControlPlane();
    restoreS3();
  }
}
