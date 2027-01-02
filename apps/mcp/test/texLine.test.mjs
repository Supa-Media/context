/**
 * `tex_line` (`manage` action `tex_line`, Dev, 2026-12-01): a person's own 1:1 with Tex between production and
 * staging Tex, from any of their agents. The gateway decides nothing: it hands Tex's Worker this connection's own
 * grant token and the call (`TEXTING.lineSelf`), and Tex's Worker asks the control plane whose number that is
 * (`apps/convex/__tests__/labWho.test.ts`, "any connection finds its own Tex line"). Pinned here: the grant token is
 * the connection's own, nothing in the arguments can name a chat or a phone, a bad call never reaches Tex, and the
 * answer is a sentence.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted, 2026-12-01):
 *  1. `toolTexLine` passing the arguments' `phone` through → "a phone or chat in the arguments never reaches Tex".
 *  2. `store.texLine` sending a fixed token instead of the session's → "reaches Tex's Worker with the connection's own grant".
 */

import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import worker from "../src/index.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { fullToolList } from "./fullToolList.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const S3_ENDPOINT = "https://s3.example-tex-line.test";
const TOKEN = `cat_texline_owner_${"0".repeat(22)}`;
const TEAM_TOKEN = `cat_texline_team_${"0".repeat(23)}`;
const asks = [];
let answer = { ok: true, to: "staging", was: "production", told: true };
const TEXTING = {
  async lineSelf(call) {
    asks.push(call);
    if (answer instanceof Error) throw answer;
    return answer;
  },
};
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, TEXTING };

function binding(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLETL",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETL",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

async function manage(args, useEnv = env, token = TOKEN) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "manage", arguments: { action: "tex_line", args } } }),
    }),
    useEnv,
    ctx
  );
  const body = JSON.parse(await response.text());
  await settle();
  return { text: body?.result?.content?.[0]?.text || "", isError: body?.result?.isError === true };
}

let restoreS3;
let restoreControlPlane;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_tl", "lineowner", binding("tl-bucket"));
  s3.bucketFor("tl-bucket").set("index.md", { body: "# Front page", etag: "i0" });
  await controlPlane.addGrant({
    workspaceId: "ws_tl",
    role: "owner",
    userId: "user_tl",
    accessToken: TOKEN,
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "mcp_client_claude_code",
  });
  await controlPlane.addGrant({
    workspaceId: "ws_tl",
    role: "owner",
    userId: "user_tl",
    accessToken: TEAM_TOKEN,
    scopes: ["context:read", "context:write"],
    clientId: "mcp_client_team",
  });
});
beforeEach(() => {
  asks.length = 0;
  answer = { ok: true, to: "staging", was: "production", told: true };
});
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

test("it is offered to a person's own connection", async () => {
  assert.ok((await fullToolList(env, TOKEN)).some((tool) => tool.name === "tex_line"));
});

test("manage tex_line reaches Tex's Worker with the connection's own grant, and says where the chat went", async () => {
  const result = await manage({ to: "staging" });
  assert.equal(result.isError, false, result.text);
  assert.match(result.text, /now answered by staging Tex/);
  assert.deepEqual(asks, [{ grantToken: TOKEN, op: "switch", to: "staging" }]);
});

test("no arguments asks where the chat is, and an unmoved chat says nothing changed", async () => {
  answer = { ok: true, to: "production" };
  assert.match((await manage({})).text, /answered by production Tex/);
  assert.deepEqual(asks, [{ grantToken: TOKEN, op: "get" }]);
  answer = { ok: true, to: "production", was: "production", told: false };
  assert.match((await manage({ to: "production" })).text, /already on production Tex/);
});

test("a phone or chat in the arguments never reaches Tex", async () => {
  await manage({ to: "staging", phone: "+15555550199", chat: "photon:+15555550100:+15555550199" });
  for (const ask of asks) assert.deepEqual(ask, { grantToken: TOKEN, op: "switch", to: "staging" });
  const direct = await import("../src/tools/texLine.js");
  const seen = [];
  await direct.toolTexLine({ texLine: async (call) => (seen.push(call), { ok: true, to: "staging", was: "production" }) }, { to: "staging", phone: "+15555550199" });
  assert.deepEqual(seen, [{ op: "switch", to: "staging" }]);
});

test("a bad target never reaches Tex, and Tex's refusal or absence is a sentence", async () => {
  assert.equal((await manage({ to: "dev" })).isError, true);
  assert.deepEqual(asks, []);
  answer = { ok: false, error: "Not switched: someone in this chat isn't staff or an opted-in tester." };
  const refused = await manage({ to: "staging" });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /isn't staff/);
  answer = new Error("down");
  assert.match((await manage({ to: "staging" })).text, /can't be reached/);
  const { TEXTING: _gone, ...withoutTex } = env;
  assert.match((await manage({ to: "staging" }, withoutTex)).text, /can't be reached/);
});

/**
 * A team-tier connection of the same person: `context:read` and `context:write`, no `context:private`. The ordinary
 * write gate lets it through, because `tex_line` writes. So the only thing between it and the person's live texting
 * line was that the tool is not advertised to it (`PRIVATE_TIER_ONLY_TOOLS`), and that list is a listing filter, not a
 * refusal: every other name in it has a second gate of its own, in the control plane or as a `scope !== "private"`
 * line here. This one had neither, and the gateway would have handed Tex's Worker a team-tier grant token.
 */
test("a team-tier connection is not offered tex_line, and a call by name is refused before Tex is asked", async () => {
  assert.ok(!(await fullToolList(env, TEAM_TOKEN)).some((tool) => tool.name === "tex_line"));
  const refused = await manage({ to: "staging" }, env, TEAM_TOKEN);
  assert.equal(refused.isError, true, refused.text);
  assert.match(refused.text, /owner/);
  assert.deepEqual(asks, []);
});

test("and a team-tier connection cannot even ask where the chat is", async () => {
  const refused = await manage({}, env, TEAM_TOKEN);
  assert.equal(refused.isError, true, refused.text);
  assert.deepEqual(asks, []);
});
