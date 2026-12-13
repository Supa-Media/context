/**
 * The one-time ticket a shell command sends to `/api/image-upload`, `/api/bot-hook` and `/api/bot-helper`
 * (`src/http/commandTicket.js`). A bot box's egress proxy replaces `Authorization` on the gateway's host with the
 * box's own MCP token (Bug Basher, 2026-12-12), so the commands send the ticket as `X-Context-Ticket` and each route
 * reads it there first. `Authorization: Bearer <ticket>` still works when that header is absent.
 *
 * ## Sabotage record
 *
 * Reading `Authorization` before `X-Context-Ticket` in `commandTicket` failed all four tests: each route got the
 * box's token in place of the ticket.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { commandTicket, TICKET_HEADER } from "../src/http/commandTicket.js";
import { handleBotHookUpload } from "../src/http/botHookUpload.js";
import { handleBotHelperClaim } from "../src/http/botHelperClaim.js";
import { handleImageUpload } from "../src/notes/imageUploads.js";

const TICKET = "a".repeat(64);
// What a bot box's egress puts in Authorization: its own token, which is ticket-shaped but not this ticket.
const PROXY_AUTH = `Bearer ctxbox_${"b".repeat(40)}`;
const PNG = Uint8Array.from(Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082", "hex"));

const req = (path, method, headers, body) => new Request(`https://mcp.example.com${path}`, { method, headers, body });

test("X-Context-Ticket wins over Authorization; Authorization still works alone; bad values are no ticket", () => {
  assert.equal(TICKET_HEADER, "X-Context-Ticket");
  assert.equal(commandTicket(req("/", "PUT", { "x-context-ticket": TICKET, authorization: PROXY_AUTH })), TICKET);
  assert.equal(commandTicket(req("/", "PUT", { authorization: `Bearer ${TICKET}` })), TICKET);
  assert.equal(commandTicket(req("/", "PUT", { authorization: "Bearer has.dots.in.it" })), "");
  assert.equal(commandTicket(req("/", "PUT", { "x-context-ticket": "short" })), "");
  // A malformed header of our own is not rescued by Authorization: the command sent the wrong thing.
  assert.equal(commandTicket(req("/", "PUT", { "x-context-ticket": "not a ticket!", authorization: `Bearer ${TICKET}` })), "");
  assert.equal(commandTicket(req("/", "PUT", {})), "");
});

test("image upload: X-Context-Ticket with a non-ticket Authorization reaches the control plane with the ticket", async () => {
  const opened = [];
  const controlPlane = { openGatewayJob: async (ticket) => (opened.push(ticket), null), reportGatewayJob: async () => {} };
  const response = await handleImageUpload(req("/api/image-upload", "PUT", { "x-context-ticket": TICKET, authorization: PROXY_AUTH }, PNG), {}, { controlPlane });
  // null from the control plane is "this ticket does not take this file"; what matters is which ticket it was asked about.
  assert.equal(response.status, 403);
  assert.deepEqual(opened, [TICKET]);
  const refused = await handleImageUpload(req("/api/image-upload", "PUT", {}, PNG), {}, { controlPlane });
  assert.equal(refused.status, 401);
  assert.match((await refused.json()).error, /X-Context-Ticket: <ticket>/);
});

test("bot hook: X-Context-Ticket with a non-ticket Authorization saves the value", async () => {
  const calls = [];
  const controlPlane = { botHookTicket: async (ticket, value) => (calls.push([ticket, value]), { host: "bot.example.com", headerEnds: "fbb2" }) };
  const response = await handleBotHookUpload(req("/api/bot-hook", "PUT", { "x-context-ticket": TICKET, authorization: PROXY_AUTH }, "Bearer s3cret-fbb2"), {}, { controlPlane });
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [[TICKET, "Bearer s3cret-fbb2"]]);
});

test("bot helper: X-Context-Ticket with a non-ticket Authorization claims the config", async () => {
  const calls = [];
  const controlPlane = { botHelper: async (_kind, { ticket }) => (calls.push(ticket), { error: "spent" }) };
  await handleBotHelperClaim(req("/api/bot-helper", "POST", { "x-context-ticket": TICKET, authorization: PROXY_AUTH }), {}, { controlPlane });
  assert.deepEqual(calls, [TICKET]);
});
