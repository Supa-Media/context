/**
 * A WORLD WITH A GROUP CHAT THAT READS ONLY ITS HOME, for the door's tests of such a chat (`texMcpHomeOnly.test.mjs`).
 *
 * The pinned workspace (`@context-lc`) holds two chats' sealed homes, a guide shared with the chat to view, and a note
 * nobody shared. The chat's grant is the sponsor's home-only one (`textGroupHomeOnly.ts`): its one row is the pin, at
 * the editor's role with read and write, named with `READS_AS_CHAT`, its home's row token and edit name, `homeOnly` and
 * its home. Its rules are what the control plane renders for a chat (`chatFolders.ts` `chatRules`): its own home
 * `team`, the guide `team` and held to view only, the other chat's home and everything else `private`.
 *
 * The stub renders one set of rules per workspace, not per reader, so `asOtherChat(world)` swaps in the other chat's
 * rendering before its grant's calls.
 *
 * Calls go over the `TexMcp` entrypoint as Tex's Worker sends them (`overDoor`, a JSON-RPC `tools/call` with the grant's
 * token in a Bearer header). This world does not build Tex's turn: the egress world that used to carry it is not
 * loadable here, so the pieces these checks need are set up directly.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import { TexMcp } from "../src/index.js";
import { createControlPlaneStub, CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createS3Backend } from "./controlPlaneStub.mjs";
import { BUILTIN_ALLOWED } from "./agentModelFixture.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

export const TOKEN_HOME_CHAT = `cat_home_only_chat_${"0".repeat(21)}`;
export const TOKEN_OTHER_CHAT = `cat_home_only_other_${"0".repeat(20)}`;
/** A chat whose people all share `@egress-team`: its home-only grant reaches that workspace too, as its asker's owner. */
export const TOKEN_REACH_CHAT = `cat_home_reach_chat_${"0".repeat(20)}`;
export const REACH_HOME = "tex/groups/cedar-tide-lantern";
export const REACH_KEY = "d".repeat(64);
const REACH_ROW = "#00000000-0000-7000-8000-0000000000b4";
export const HOME = "tex/groups/orbit-lamp-river";
export const OTHER_HOME = "tex/groups/maple-stone-harbor";
/** The chat's key, and its grant's chat (`texChatId`): the chat's ledger and its own notes are named by it. */
export const CHAT_KEY = "c".repeat(64);
export const OTHER_KEY = "e".repeat(64);
const ROW = "#00000000-0000-7000-8000-0000000000b2";
/** The guide's row, held to view: no edit name. */
const GUIDES_ROW = "#00000000-0000-7000-8000-0000000000b1";
const OTHER_ROW = "#00000000-0000-7000-8000-0000000000b3";
const S3_ENDPOINT = "https://s3.example-egress.test";

/** The chat's rules, as the workspace object renders them for the chat whose home is `home` (`chatRulesFrom`). */
export function chatRulesFor(home, other) {
  return {
    etag: `rules-${home.split("/").pop()}`,
    accessVersion: 1,
    folders: [
      { prefix: home, visibility: "team" },
      { prefix: "guides", visibility: "team" },
      { prefix: other, visibility: "private" },
      { prefix: "archive", visibility: "private" },
    ],
    notes: [],
    readOnly: { folders: ["guides"], notes: [] },
  };
}

/** The rules the workspace object keeps for guests and chats, each folder open to whoever holds its row's token. */
export function guestRulesFor(rowOf) {
  return { etag: "rules-guests", accessVersion: 1, folders: Object.entries(rowOf).map(([prefix, row]) => ({ prefix, visibility: `@${row}` })), notes: [] };
}

/** A workspace's storage binding, in a bucket of the test's own. */
const binding = (bucket) => ({
  provider: "s3",
  status: "active",
  endpoint: S3_ENDPOINT,
  region: "auto",
  bucket,
  accessKeyId: "AKIAEXAMPLEEXAMPLEHH",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEHH",
  forcePathStyle: true,
  capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
});

/** The gateway's `TexMcp` entrypoint as a service binding: every request handed to it, as Tex's Worker's binding does. */
function texMcpBinding(env) {
  const seen = [];
  return {
    seen,
    async fetch(request) {
      seen.push(new URL(request.url).pathname);
      const { ctx, settle } = createWorkerCtx();
      const response = await TexMcp.fetch(request, env, ctx);
      await settle();
      return response;
    },
  };
}

/** The pin, both chats' grants and their notes, on a control plane and buckets of the test's own. */
export async function homeOnlyWorld() {
  const s3 = createS3Backend(S3_ENDPOINT);
  const restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  const restoreControlPlane = controlPlane.install();
  controlPlane.serveTreesFrom(null, { s3 });
  const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, TEX_STORE: texStoreNamespace().namespace, DAY_SUMMARIES: "off" };
  notesOnObjects(controlPlane, env);
  controlPlane.addWorkspace("ws_egress_team", "egress-team", binding("tenant-egress-team"), { kind: "shared" });
  controlPlane.addWorkspace("ws_home_pin", "context-lc", binding("tenant-home-pin"), { kind: "shared" });
  const chatGrant = (accessToken, userId, row, chatHome, texChatId, extra = {}) =>
    controlPlane.addGrant({
      accessToken, workspaceId: "ws_home_pin", role: "editor", scopes: ["context:read", "context:write"],
      clientId: "context_texts_group", clientName: "Tex (group chats)", userId,
      grantedNames: ["#reads-as-chat", GUIDES_ROW, row, `${row}!edit`], homeOnly: true, chatHome, texChatId, ...extra,
    });
  await chatGrant(TOKEN_HOME_CHAT, "user_egress", ROW, HOME, CHAT_KEY);
  await chatGrant(TOKEN_OTHER_CHAT, "user_other_sponsor", OTHER_ROW, OTHER_HOME, OTHER_KEY);
  await chatGrant(TOKEN_REACH_CHAT, "user_egress", REACH_ROW, REACH_HOME, REACH_KEY, { alsoMemberOf: [{ workspaceId: "ws_egress_team", role: "owner" }] });
  // The people's shared workspace: its notes are team's, so the chat that reaches it may write there.
  controlPlane.holdRules("ws_egress_team", { etag: "rules-team-notes-1", accessVersion: 1, folders: [{ prefix: "notes", visibility: "team" }], notes: [] });
  controlPlane.holdGuestRules("ws_home_pin", guestRulesFor({ [HOME]: ROW, [OTHER_HOME]: OTHER_ROW, [REACH_HOME]: REACH_ROW, guides: GUIDES_ROW }));
  asHomeChat({ controlPlane });
  controlPlane.setBuiltinVerdict("ws_home_pin", BUILTIN_ALLOWED);
  const pin = s3.bucketFor("tenant-home-pin");
  pin.set(`${HOME}/plan.md`, { body: "# Plan\n\nLisbon in May.\n", etag: "h1" });
  pin.set("guides/welcome.md", { body: "# Welcome\n\nGUIDE-MARKER\n", etag: "h2" });
  pin.set(`${OTHER_HOME}/secret.md`, { body: "# Theirs\n\nOTHER-CHAT-MARKER\n", etag: "h3" });
  pin.set("ops/private.md", { body: "# Ops\n\nOPS-MARKER\n", etag: "h4" });
  const world = { s3, controlPlane, env, pin, binding: texMcpBinding(env), restore: () => { restoreControlPlane(); restoreS3(); } };
  return world;
}

/** The rules the chat's own grant is served. */
export function asHomeChat(world) {
  world.controlPlane.holdRules("ws_home_pin", chatRulesFor(HOME, OTHER_HOME));
  world.controlPlane.holdSetupRules("ws_home_pin", chatRulesFor(HOME, OTHER_HOME));
}

/** The rules the other chat's grant is served: its home `team`, this chat's `private`. */
export function asOtherChat(world) {
  world.controlPlane.holdRules("ws_home_pin", chatRulesFor(OTHER_HOME, HOME));
  world.controlPlane.holdSetupRules("ws_home_pin", chatRulesFor(OTHER_HOME, HOME));
}

/** The pin's live note keys (no plumbing, no tombstones). */
export function pinNotes(world) {
  return [...world.pin.keys()].filter((key) => !key.startsWith(".context") && !String(world.pin.get(key)?.body ?? "").startsWith("context.logical-delete")).sort();
}

/** The body at `path` in the pin, as text, or undefined. */
export function pinBody(world, path) {
  const value = world.pin.get(path)?.body;
  return typeof value === "string" ? value : value === undefined ? undefined : new TextDecoder().decode(value);
}

let ids = 0;

/** One JSON-RPC request over the `TexMcp` binding, as Tex's Worker sends it: `{ status, result }`. */
export async function overDoor(world, token, path, method, params) {
  const response = await world.binding.fetch(new Request(`https://context-mcp${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++ids, method, params }),
  }));
  const body = await response.json().catch(() => null);
  return { status: response.status, result: body?.result ?? null };
}

/** One tool call over the door, by its pre-v2 name (`legacy`), or in the six's shape. */
export const doorCall = (world, token, name, args, { legacy = true, meta = {} } = {}) =>
  overDoor(world, token, "/tex-mcp/call", "tools/call", { name, arguments: args, _meta: { ...(legacy ? { legacy: true } : {}), ...meta } });

/** One Tex action over the door. */
export const doorAction = (world, token, name, args) => overDoor(world, token, "/tex-mcp/action", "tools/call", { name, arguments: args });

export const textOf = (result) => (Array.isArray(result?.content) ? result.content.map((part) => part?.text ?? "").join("") : "");
