/**
 * WHETHER A WRITE MADE ITS NOTE, CARRIED OVER THE TEX DOOR (`http/texMcpDoor.js` `_meta.created`).
 *
 * In-process a write's answer carries an activity hint under a Symbol (`texContract/activityHint.cjs`), which no JSON
 * carries. Tex's own checks read it: a note Tex made this turn is its own to move or archive, and a page floor tells a
 * new note from a changed one. Over the door the hint is lost in JSON, so the door sends `_meta.created` for a call
 * that made its note, and Tex's side puts the hint back. This file holds the door's half: `created` goes back only
 * when the write made the note, and nothing else is sent with it. Tex's side (putting the hint back on its result) is
 * tested in Tex's own repository.
 *
 * Sabotage: with the door's `created` mark dropped, the first test here fails; with the door sending `created` for a
 * write that changed a note, the second fails.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { serveTexMcp, TEX_MCP_CALL_PATH } from "../src/http/texMcpDoor.js";
import { withActivityHint } from "../../../packages/shared/src/texContract/activityHint.cjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { doorCall } from "./recordedDoor.mjs";

const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };
const TOKEN = `cat_texmcp_created_${"6".repeat(22)}`;
const S3_ENDPOINT = "https://s3.example-texmcp-created.test";

let restoreS3;
let restoreControlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_texmcp_created", "texmcpcreated", {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket: "texmcp-created",
    accessKeyId: "AKIAEXAMPLEEXAMPLETM",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETM",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  });
  s3.bucketFor("texmcp-created").set("index.md", { body: "# Created", etag: "c0" });
  await controlPlane.addGrant({ workspaceId: "ws_texmcp_created", role: "owner", userId: "user_texmcp_created", accessToken: TOKEN, scopes: ["context:read", "context:write"], clientId: "context_texts" });
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

/** The door as a binding, with a dispatcher whose answer each test sets: `answer(params)` gives the tool's result. */
function doorWith(answer) {
  const tools = {
    call: async (params) => answer(params),
    action: async () => ({ content: [] }),
    list: async () => [],
  };
  return {
    async fetch(request) {
      const { ctx, settle } = createWorkerCtx();
      const response = await serveTexMcp(request, env, ctx, { tools });
      await settle();
      return response;
    },
  };
}

test("a write that made its note comes back from the door marked created, and with nothing else of its own", async () => {
  const door = doorWith(() => withActivityHint({ content: [{ type: "text", text: "written: a.md" }] }, { created: true }));
  const result = await doorCall(door, TOKEN, { name: "write_note", arguments: { path: "a.md" } });
  assert.deepEqual(result, { content: [{ type: "text", text: "written: a.md" }], _meta: { created: true } });
});

test("a write that changed a note, or a created mark of any other value, carries no created mark", async () => {
  const hints = [undefined, { created: false }, { created: "yes" }];
  for (const hint of hints) {
    const door = doorWith(() => (hint ? withActivityHint({ content: [{ type: "text", text: "written: a.md" }] }, hint) : { content: [{ type: "text", text: "written: a.md" }] }));
    const result = await doorCall(door, TOKEN, { name: "write_note", arguments: { path: "a.md" } });
    assert.equal(result._meta?.created, undefined, JSON.stringify(hint));
    assert.equal(result.content[0].text, "written: a.md");
  }
});
