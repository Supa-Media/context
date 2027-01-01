/**
 * Tex's self-review, run in Tex's own Worker over Context's door (the requests are Tex's Worker's, as
 * `test/recordedDoor.mjs` sends them; `src/tools/texReview.js`, docs/decisions/texting-assistant/tex-service.md). The gateway's `/agent/review` is gone: the
 * chat object that saw a conversation go quiet runs the review itself, on the one grant the watch minted for it, and
 * reaches Context only over the `TexMcp` binding: `tex_session`, the ledger, `tex_review` (its switch and mark, the
 * tier, the filing), `tex_state` (the mark's claim) and `tex_model` (purpose `self-review`, counted on the daily cap and
 * metered on the grant's own person like a mail run).
 *
 * These checks are the attacks: another person's grant reaching this person's conversation or mark, a grant that is
 * not Tex's texting grant, an argument naming a token or a workspace, a grant naming another conversation's key, and
 * the action asked as a model's tool. Every value is fake; this repository is public.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29), each with the failures it caused.
 *
 *   `texReviewAction` filing on `args.review.accessToken` before the session's token
 *     → "the tier and the filing are asked on the grant's own token" fails (1)
 *   `texReviewAction` taking any client id, with any key shape
 *     → "each grant names only its own conversation" and "a grant that is not Tex's texting grant is refused" fail (2)
 *   `texReviewAction`'s start taking any key shape (a group key on a person's grant)
 *     → "each grant names only its own conversation" fails (1)
 *   `texReviewAction` passing the review's fields through unfiltered
 *     → "the tier and the filing are asked on the grant's own token" fails (1: the extra fields reach the control plane)
 *   the `self-review` purpose unmetered again (`unmetered: true`, the exemption removed)
 *     → "a quiet 1:1 is reviewed in Tex's Worker" fails (1: no usage report on Dev's workspace)
 */

import { notesOnObjects } from "./objectHomes.mjs";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TexMcp } from "../src/index.js";
import { texReviewAction } from "../src/tools/texReview.js";
import { callToolForSession } from "../src/tools/session.js";
import { doorCall } from "./recordedDoor.mjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-tex-review.test";
const DEV_TOKEN = `cat_texreview_dev_${"0".repeat(21)}`;
const EVE_TOKEN = `cat_texreview_eve_${"1".repeat(21)}`;
const APP_TOKEN = `cat_texreview_app_${"2".repeat(21)}`;
const GROUP_TOKEN = `cat_texreview_grp_${"3".repeat(21)}`;
const AI = { AI_GATEWAY_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", AI_GATEWAY_ID: "context-gw", AI_GATEWAY_TOKEN: `gw-token-${"b".repeat(20)}` };
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET, TEX_REVIEW: "on", ...AI };
const SCORES = { goal: 7, independence: 6, turns: 8, friendly: 7, calm: 9 };
const GROUP_KEY = "a".repeat(64);
/** The self-review round Tex's Worker sends for a quiet 1:1 (its brief, as the review's own model call carries it). */
const REVIEW_ROUND = { model: "claude-test-5", max_tokens: 2000, system: "You review one finished conversation.", messages: [{ role: "user", content: "User: find my avocado note\nTex: Here it is." }] };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLERV",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLERV",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

/** The `CONTEXT_MCP` binding as Tex's Worker holds it, on a gateway whose env is `over`. */
const bindingOn = (over) => ({
  async fetch(request) {
    const { ctx, settle } = createWorkerCtx();
    const response = await TexMcp.fetch(request, over, ctx);
    await settle();
    return response;
  },
});
const binding = bindingOn(env);

/** What the AI Gateway was sent; what the control plane's review route was asked, with the token it came with. */
const sent = [];
const reviewCalls = [];
let controlPlane;
const restore = [];
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restore.push(s3.install());
  controlPlane = createControlPlaneStub();
  restore.push(controlPlane.install());
  const stubbed = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.startsWith("https://gateway.ai.cloudflare.com/")) {
      sent.push(JSON.parse(init.body));
      return Response.json({ content: [{ type: "text", text: JSON.stringify({ scores: SCORES, task: "notes", signals: [] }) }], usage: { input_tokens: 30, output_tokens: 9 }, stop_reason: "end_turn" });
    }
    if (url === `${CONTROL_PLANE_ORIGIN}/gateway/tex-review`) {
      const body = JSON.parse(init.body);
      reviewCalls.push(body);
      if (body.mode === "tier") return Response.json({ tier: "scores" });
      if (body.mode === "facts") return Response.json({ facts: { kind: "one", sender: { userId: "user_texreview_dev", team: false, new: true }, people: [{ userId: "user_texreview_dev", team: false }], spend: {}, filing: true } });
      if (body.mode === "note") return Response.json({ filed: true });
      return Response.json({ review: { filed: "scores" } });
    }
    return stubbed(input, init);
  };
  restore.push(() => (globalThis.fetch = stubbed));
  controlPlane.serveTreesFrom(null, { s3 });
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_texreview_dev", "texreviewdev", storage("texreview-dev"));
  controlPlane.addWorkspace("ws_texreview_eve", "texrevieweve", storage("texreview-eve"));
  s3.bucketFor("texreview-dev").set("index.md", { body: "# Dev", etag: "d0" });
  s3.bucketFor("texreview-eve").set("index.md", { body: "# Eve", etag: "e0" });
  const scopes = ["context:read", "context:write", "context:private"];
  await controlPlane.addGrant({ workspaceId: "ws_texreview_dev", role: "owner", userId: "user_texreview_dev", accessToken: DEV_TOKEN, scopes, clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_texreview_eve", role: "owner", userId: "user_texreview_eve", accessToken: EVE_TOKEN, scopes, clientId: "context_texts" });
  await controlPlane.addGrant({ workspaceId: "ws_texreview_dev", role: "owner", userId: "user_texreview_dev", accessToken: APP_TOKEN, scopes, clientId: "claude_desktop" });
  await controlPlane.addGrant({ workspaceId: "ws_texreview_dev", role: "owner", userId: "user_texreview_dev", accessToken: GROUP_TOKEN, scopes, clientId: "context_texts_group" });
});
after(() => {
  for (const undo of restore.reverse()) undo?.();
});

const action = (token, args, over = binding) => doorCall(over, token, { name: "tex_review", arguments: args }, { action: true });

test("a quiet 1:1's review over the door: tier and filing on Dev's own token, its round metered on Dev's own person", async () => {
  sent.length = 0;
  reviewCalls.length = 0;
  const reports = controlPlane.builtinReports.length;
  assert.deepEqual((await action(DEV_TOKEN, { op: "start", key: "texts" })).structuredContent, { on: true, mark: null });
  assert.deepEqual((await action(DEV_TOKEN, { op: "tier" })).structuredContent, { tier: "scores" });
  // The review's own model round, counted on the cap and metered on Dev, the grant's own person: never on nobody.
  const round = await doorCall(binding, DEV_TOKEN, { name: "tex_model", arguments: { purpose: "self-review", op: "round", body: REVIEW_ROUND } }, { action: true });
  assert.equal(round.isError, undefined, round.content?.[0]?.text);
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0].system), /You review one finished conversation/);
  assert.equal(sent[0].max_tokens, 2000);
  assert.match(JSON.stringify(sent[0].messages), /avocado/);
  assert.equal(controlPlane.builtinReports.length, reports + 1);
  assert.equal(controlPlane.builtinReports.at(-1).workspaceId, "ws_texreview_dev");
  assert.equal(controlPlane.builtinReports.at(-1).background, undefined);
  // The filing, on Dev's own token, with the scores alone on the scores tier.
  const filed = await action(DEV_TOKEN, { op: "file", review: { reason: "ended", scores: SCORES, signals: [], texts: 1 } });
  assert.deepEqual(filed.structuredContent, { filed: "scores" });
  assert.deepEqual(reviewCalls.map((call) => [call.mode ?? "file", call.accessToken]), [["tier", DEV_TOKEN], ["file", DEV_TOKEN]]);
  assert.deepEqual(reviewCalls[1].scores, SCORES);
  assert.equal(reviewCalls[1].words, undefined);
});

test("the facts and a note are asked on the grant's own token, with only their own fields", async () => {
  reviewCalls.length = 0;
  const facts = await action(DEV_TOKEN, { op: "facts", texts: 3 });
  assert.equal(facts.structuredContent.facts.sender.new, true);
  assert.deepEqual(facts.structuredContent.facts.people, [{ userId: "user_texreview_dev", team: false }]);
  const note = { note: "review", now: 1, scores: SCORES, id: "abcdef12", body: "# Review\n\nWith {{people}}.", accessToken: EVE_TOKEN, workspaceId: "ws_texreview_eve", path: "../elsewhere.md" };
  assert.deepEqual((await action(DEV_TOKEN, { op: "note", note })).structuredContent, { filed: true });
  assert.deepEqual(reviewCalls.map((call) => [call.mode, call.accessToken]), [["facts", DEV_TOKEN], ["note", DEV_TOKEN]]);
  assert.equal(reviewCalls[0].texts, 3);
  const sentNote = reviewCalls[1];
  assert.equal(sentNote.workspaceId, undefined);
  assert.equal(sentNote.path, undefined);
  assert.equal(sentNote.body, "# Review\n\nWith {{people}}.");
  const extra = await action(DEV_TOKEN, { op: "facts", texts: 3, accessToken: EVE_TOKEN });
  assert.equal(extra.isError, true);
  assert.equal(reviewCalls.length, 2);
});

test("another person's grant reaches only their own conversation and mark", async () => {
  sent.length = 0;
  reviewCalls.length = 0;
  // Eve has said nothing to Tex: her own texts and their mark are the only ones her grant reads, and none is Dev's.
  assert.deepEqual((await action(EVE_TOKEN, { op: "start", key: "texts" })).structuredContent, { on: true, mark: null });
  // Her tier is asked on her own token, whatever the call names.
  const tier = await action(EVE_TOKEN, { op: "tier" });
  assert.deepEqual(tier.structuredContent, { tier: "scores" });
  assert.deepEqual(reviewCalls.map((call) => call.accessToken), [EVE_TOKEN]);
});

test("the tier and the filing are asked on the grant's own token: no argument names a token or a workspace", async () => {
  reviewCalls.length = 0;
  const named = await action(EVE_TOKEN, { op: "tier", accessToken: DEV_TOKEN });
  assert.equal(named.isError, true);
  const filed = await action(EVE_TOKEN, { op: "file", review: { reason: "ended", scores: SCORES, signals: [], texts: 1, accessToken: DEV_TOKEN, workspaceId: "ws_texreview_dev" } });
  assert.deepEqual(filed.structuredContent, { filed: "scores" });
  assert.equal(reviewCalls.length, 1);
  assert.equal(reviewCalls[0].accessToken, EVE_TOKEN);
  assert.equal(reviewCalls[0].workspaceId, undefined);
  assert.deepEqual(Object.keys(reviewCalls[0]).sort(), ["accessToken", "reason", "scores", "signals", "texts"]);
});

test("each grant names only its own conversation: a person's texts, or a group chat's by its hash", async () => {
  assert.equal((await action(DEV_TOKEN, { op: "start", key: `group-${GROUP_KEY}` })).isError, true);
  assert.equal((await action(DEV_TOKEN, { op: "start", key: "../texts" })).isError, true);
  assert.equal((await action(GROUP_TOKEN, { op: "start", key: "texts" })).isError, true);
  assert.deepEqual((await action(GROUP_TOKEN, { op: "start", key: `group-${GROUP_KEY}` })).structuredContent, { on: true, mark: null });
  assert.equal((await action(DEV_TOKEN, { op: "start", key: "texts", workspace: "ws_texreview_eve" })).isError, true);
  assert.equal((await action(DEV_TOKEN, { op: "nope" })).isError, true);
});

test("a grant that is not Tex's texting grant is refused: nothing read, asked or sent", async () => {
  sent.length = 0;
  reviewCalls.length = 0;
  // Context answers no Tex session for it at all (`tex_session`), so nothing past that is asked.
  assert.equal((await doorCall(binding, APP_TOKEN, { name: "tex_session", arguments: {} }, { action: true })).isError, true);
  for (const args of [{ op: "start", key: "texts" }, { op: "tier" }, { op: "file", review: { scores: SCORES } }]) assert.equal((await action(APP_TOKEN, args)).isError, true);
  // Its model round is refused too: the self-review's purpose is Tex's texting grants'.
  const round = await doorCall(binding, APP_TOKEN, { name: "tex_model", arguments: { purpose: "self-review", op: "round", body: { model: "claude-test-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] } } }, { action: true });
  assert.equal(round.isError, true);
  assert.equal(sent.length, 0);
  assert.equal(reviewCalls.length, 0);
});

test("switched off at Context, the door says so, and nothing is asked", async () => {
  sent.length = 0;
  reviewCalls.length = 0;
  const off = bindingOn({ ...env, TEX_REVIEW: "off" });
  assert.deepEqual((await action(DEV_TOKEN, { op: "start", key: "texts" }, off)).structuredContent, { on: false, mark: null });
  assert.equal(sent.length, 0);
  assert.equal(reviewCalls.length, 0);
});

test("tex_review is no model's tool, and has no door in-process", async () => {
  const session = { actorClientId: "context_texts", actorUserId: "user_texreview_dev", workspaceId: "ws_texreview_dev", scopes: ["context:read", "context:write"], accessToken: DEV_TOKEN };
  const dispatched = await callToolForSession({ name: "tex_review", arguments: { op: "tier" } }, { getSettings: async () => null, readFile: async () => null, get: async () => null }, session);
  assert.equal(dispatched.isError, true);
  const plane = { texReviewTier: async () => "full", fileTexReview: async () => "full" };
  assert.equal((await texReviewAction({ op: "tier" }, {}, session, {})).isError, true);
  assert.equal((await texReviewAction({ op: "tier" }, {}, session, { env: {}, controlPlane: plane })).structuredContent.tier, "full");
  // A filing that never answered is a refusal, so Tex's side keeps the turns marked.
  const threw = await texReviewAction({ op: "file", review: { scores: SCORES } }, {}, session, { env: {}, controlPlane: { ...plane, fileTexReview: async () => Promise.reject(new Error("timed out")) } });
  assert.equal(threw.isError, true);
});
