// Tex's position line (`src/orient/texSeat.js`) over the real Tex door, with real Tex grants, asked from the person's own
// workspace about a shared one (`context: "@team"`). A stand-in store hid that a Tex grant could never read the chart.
//
// Sabotage, confirmed: the line read from the org chart → "its own person" fails; `groupChat` dropped, `sees(path)`
// dropped, or the person check dropped → "another member, a group chat and a hidden note" fails.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { createControlPlaneStub, CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createS3Backend } from "./controlPlaneStub.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const S3_ENDPOINT = "https://s3.example-door-seat.test";
const token = (name) => `cat_door_seat_${name}_${"0".repeat(24)}`;
const storage = (bucket) => ({
  provider: "s3", status: "active", endpoint: S3_ENDPOINT, region: "auto", bucket, forcePathStyle: true,
  accessKeyId: "AKIAEXAMPLEEXAMPLEDS", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEDS",
  capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
});
const LINE = /^Tex is @ana's executive assistant in this workspace, in the position Executive assistant \(pos-2\): `organization\/positions\/ea\/about\.md`\./;

let env;
let restore;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  const restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  const restoreControlPlane = controlPlane.install();
  restore = () => (restoreControlPlane(), restoreS3());
  controlPlane.serveTreesFrom(null, { s3 });
  // As in production: the delegate setting names somebody else.
  env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, TEX_STORE: texStoreNamespace().namespace, DAY_SUMMARIES: "off", CONTEXT_DELEGATE_SEAT: "@someone", CONTEXT_ORG_CORE: "on", CONTEXT_AUTHORITY_PREVIEW: "on" };
  notesOnObjects(controlPlane, env);
  for (const name of ["ana", "ben"]) controlPlane.addWorkspace(`ws_seat_${name}`, name, storage(`seat-${name}`));
  for (const [name, visibility] of [["team", "team"], ["hidden", "private"]]) {
    controlPlane.addWorkspace(`ws_seat_${name}`, name, storage(`seat-${name}`), { kind: "shared" });
    controlPlane.holdRules(`ws_seat_${name}`, { etag: `rules-${name}`, accessVersion: 1, folders: [{ prefix: "organization", visibility }], notes: [] });
    const bucket = s3.bucketFor(`seat-${name}`);
    bucket.set("organization/positions/lead/about.md", { body: '---\nid: lead\npos: pos-1\ntitle: Lead\nkind: human\nholder: "@ana"\nactor: user_ana\n---\n\n# Lead\n', etag: "1" });
    bucket.set("organization/positions/ea/about.md", { body: "---\nid: ea\npos: pos-2\ntitle: Executive assistant\nkind: bot\nactor: tex\nreports_to: lead\n---\n\n# Executive assistant\n", etag: "2" });
  }
  const shared = ["team", "hidden"].map((name) => ({ workspaceId: `ws_seat_${name}`, role: "editor" }));
  const scopes = ["context:read", "context:write"];
  for (const name of ["ana", "ben"]) {
    await controlPlane.addGrant({ accessToken: token(name), workspaceId: `ws_seat_${name}`, role: "owner", scopes: [...scopes, "context:private"], clientId: "context_texts", userId: `user_${name}`, alsoMemberOf: shared });
  }
  await controlPlane.addGrant({ accessToken: token("group"), workspaceId: "ws_seat_team", role: "editor", scopes, clientId: "context_texts_group", userId: "user_ana", texChatId: "c".repeat(64), alsoMemberOf: [{ workspaceId: "ws_seat_ana", role: "owner" }] });
});
after(() => restore?.());

async function orient(name, about, context) {
  const { ctx, settle } = createWorkerCtx();
  const response = await TexMcp.fetch(
    new Request("https://context-mcp/tex-mcp/call", {
      method: "POST",
      headers: { Authorization: `Bearer ${token(name)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "orient", arguments: { about, context }, _meta: { legacy: true } } }),
    }),
    env,
    ctx,
  );
  const { result } = await response.json();
  await settle();
  assert.notEqual(result?.isError, true, JSON.stringify(result));
  return result.content.map((part) => part.text ?? "").join("");
}

for (const about of ["roster", "org"]) {
  test(`${about}: its own person's Tex is told, asking from their own workspace`, async () => {
    assert.match(await orient("ana", about, "@team"), LINE);
  });
  test(`${about}: another member, a group chat and a hidden note are told nothing`, async () => {
    for (const [name, context] of [["ben", "@team"], ["group", "@team"], ["ana", "@hidden"]]) {
      assert.doesNotMatch(await orient(name, about, context), /Tex is|pos-2|positions\/ea/, `${name} ${context}`);
    }
  });
}
