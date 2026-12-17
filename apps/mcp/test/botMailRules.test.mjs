/**
 * Bots are taught the mail rules the code scores them by (Dev, 2026-12-01): an ask is a line to one named bot, every
 * ask is answered or closed with a reason, and kudos and critiques are one per bot per New York day, read only by
 * people. The guide, an area's orient, the check-in and the write tool's schema all say so, with the code's limits.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { BOT_MAIL_RULES, CHECK_ANSWER_LINE, LEAVE_CALL, botMailRulesText } from "../src/orient/botMailRules.js";
import { botGuideAnswer } from "../src/orient/botGuide.js";
import { MAX_REASON } from "../src/workspaceStore/botEvents.js";
import { MAX_FEEDBACK_REASON, FEEDBACK_ZONE } from "../src/workspaceStore/botFeedback.js";
import { isRequest } from "../src/workspaceStore/botScorecard.js";
import { noteWriteToolDefinitions } from "../src/tools/schemas/notes.js";
import { areaToolDefinitions } from "../src/tools/schemas/areas.js";

test("the rules carry the code's own limits and zone", () => {
  const text = botMailRulesText();
  assert.match(text, new RegExp(`at most ${MAX_REASON} characters`));
  assert.match(text, new RegExp(`at most ${MAX_FEEDBACK_REASON} characters`));
  assert.equal(FEEDBACK_ZONE, "America/New_York");
  assert.match(text, /per New York day/);
  assert.match(text, /close: true, reason, where/);
});

test("what the rules call an ask is what the scorecard counts", () => {
  assert.match(BOT_MAIL_RULES[0], /to one named reader .* is an ask/);
  assert.equal(isRequest({ event: "asked", mailKind: "note", addressed: "one" }), true);
  assert.equal(isRequest({ event: "asked", mailKind: "note", addressed: "everyone" }), false);
});

test("the bot guide and the check-in teach them", () => {
  const guide = botGuideAnswer("bots");
  for (const line of BOT_MAIL_RULES) assert.ok(guide.includes(line), line.slice(0, 40));
  assert.match(CHECK_ANSWER_LINE, /close: true, reason, where/);
});

test("the write tool's mail args teach asks, close and kudos", () => {
  const mail = noteWriteToolDefinitions().find((tool) => tool.name === "write_note").inputSchema.properties.mail.properties;
  assert.match(mail.to.description, /ask/);
  assert.match(mail.reason.description, new RegExp(`at most ${MAX_REASON} characters`));
  assert.match(mail.kudos.description, /per New York day/);
});

test("the rules and the bot descriptors teach leaving and the hand-over (#263)", () => {
  assert.ok(BOT_MAIL_RULES.some((line) => line.includes(LEAVE_CALL)));
  assert.match(LEAVE_CALL, /leave: true/);
  assert.match(botGuideAnswer("bots"), /revoked, removed or archived connection is free again/);
  const props = areaToolDefinitions()[0].inputSchema.properties;
  assert.match(props.bind_bot.description, /takes over the joins your earlier card left/);
  assert.match(props.setup_bot.description, /takes over the joins your earlier card left/);
});

// Dev2, 2026-12-16: bots kept mailing each other by name after positions shipped, because every rule they read said
// "name the one bot". Each place that teaches an ask now says to mail the position where a chart is published.
test("the rules, the check-in and the write tool's to teach mailing the position, not the bot", () => {
  const role = /role:<pos-N/;
  assert.match(BOT_MAIL_RULES[0], role);
  assert.match(BOT_MAIL_RULES[0], /inbox\/mail\/direct/);
  assert.doesNotMatch(BOT_MAIL_RULES[0], /name the one bot/);
  assert.match(CHECK_ANSWER_LINE, role);
  const write = noteWriteToolDefinitions().find((tool) => tool.name === "write_note");
  assert.match(write.inputSchema.properties.mail.properties.to.description, /^send: for work that is a position's job, "role:<pos-N/);
  assert.doesNotMatch(write.description, /name the one bot you need/);
  assert.match(write.description, /goes to the position, never the bot that holds it/);
});
