import { strict as assert } from "node:assert";
import { texClaudeOffer } from "../src/tools/texClaudeOffer.js";
import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../src/machines/reach.js";

const session = { actorClientId: TEXTS_CLIENT_ID, workspaceKind: "personal", role: "owner", workspaceId: "team-person", flags: ["tex.claude-offer"] };
const env = { CLAUDE_OFFER_ROLLOUT: "team", CLAUDE_OFFER_TEAM_WORKSPACES: "team-person, another" };
const store = { access: { claudeOffer: { get: async () => null, connection: async () => "none" } } };
const read = async (s = store, identity = session, config = env) => (await texClaudeOffer(s, identity, config)).structuredContent.may_offer;
assert.equal(await read(), true);
assert.equal(await read(store, session, {}), false);
assert.equal(await read(store, session, { ...env, CLAUDE_OFFER_ROLLOUT: "everyone" }), false);
assert.equal(await read(store, session, { ...env, CLAUDE_OFFER_TEAM_WORKSPACES: "another" }), false);
assert.equal(await read(store, { ...session, flags: [] }), false);
assert.equal(await read(store, { ...session, role: "member" }), false);
assert.equal(await read(store, { ...session, actorClientId: undefined }), false);
assert.equal(await read(store, { ...session, actorClientId: "context_console" }), false);
assert.equal(await read(store, { ...session, actorClientId: TEXTS_GROUP_CLIENT_ID }), false);
assert.equal(await read(store, { ...session, texChatId: "a".repeat(64) }), false);
assert.equal(await read({ access: { claudeOffer: { ...store.access.claudeOffer, get: async () => ({ offeredAt: 1 }) } } }), false);
assert.equal(await read({ access: { claudeOffer: { ...store.access.claudeOffer, get: async () => ({}) } } }), false);
assert.equal(await read({ access: { claudeOffer: { ...store.access.claudeOffer, connection: async () => "unknown" } } }), false);
assert.equal(await read({ access: { claudeOffer: { ...store.access.claudeOffer, get: async () => { throw Error("unavailable"); } } } }), false);
assert.equal(await read({}), false);
// Exercise the real person client: a malformed response is not an empty history.
const { personAccessClient } = await import("../src/workspaceStore/personClient.js");
const access = personAccessClient(async (op) => op.endsWith("connection") ? { connection: "none" } : {}, "team-person");
assert.equal(await read({ access }), false);
console.log("Tex Claude offer read checks passed");
