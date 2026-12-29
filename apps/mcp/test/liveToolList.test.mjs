/**
 * The live tool list in `orient`: every tool this connection may call and its
 * arguments, rendered from the definitions `tools/list` serves, shown in full
 * when the client's copy is behind or the agent asks, and as one line
 * otherwise.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import worker from "../src/index.js";
import { toolDefinitions } from "../src/tools/registry.js";
import { TOOL_NEWS } from "../src/tools/news.js";
import { appDropsUnknownArguments, liveToolListSection, refreshStep, purposeOf, toolLine, typeOf } from "../src/tools/liveList.js";
import { SIX_TOOLS_LINE } from "../src/orient/tool.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const DAY = 24 * 60 * 60 * 1000;
const HEADING = "## Context's tools as they are today";
const WORKSPACES = "## Workspaces";

/* -------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* -------------------------------------------------------------------------- */

test("types read the way a model passes them", () => {
  assert.equal(typeOf({ type: "string" }), "string");
  assert.equal(typeOf({ type: "string", enum: ["private", "team"] }), '"private"|"team"');
  assert.equal(typeOf({ type: "array", items: { type: "string" } }), "string[]");
  assert.equal(
    typeOf({ type: "object", properties: { action: {}, thread: {} }, required: ["action"] }),
    "{action*, thread}"
  );
  assert.equal(
    typeOf({ type: "array", items: { type: "object", properties: { name: {} }, required: ["name"] } }),
    "{name*}[]"
  );
  assert.equal(typeOf({ type: ["string", "null"] }), "string|null");
  assert.equal(typeOf({ oneOf: [{ type: "string" }, { type: "integer" }] }), "string|integer");
  assert.equal(typeOf(undefined), "any");
});

test("a purpose is the first sentence, not the first full stop", () => {
  assert.equal(purposeOf("List notes under a prefix (e.g. 'a/'), or everywhere. Then more."), "List notes under a prefix (e.g. 'a/'), or everywhere.");
  assert.equal(purposeOf("Owner only. Rotate every key. More."), "Owner only. Rotate every key.");
  assert.ok(purposeOf(`${"word ".repeat(60)}end.`).endsWith("…"));
  assert.equal(purposeOf(undefined), "");
});

test("a tool line marks required arguments and leaves the shared context argument out", () => {
  const line = toolLine({
    name: "write_note",
    description: "Write a note into the person's own context. Long story.",
    inputSchema: {
      properties: { path: { type: "string" }, images: { type: "array", items: { type: "object" } }, context: { type: "string" } },
      required: ["path"],
    },
  });
  assert.equal(line, "- write_note — Write a note into the person's own context.\n  path*: string · images: object[]");
  assert.match(toolLine({ name: "list_links", description: "Links.", inputSchema: {} }), /\(no arguments\)/);
});

test("the list is generated from the definitions: every tool and every argument, nothing hand-kept", () => {
  const tools = toolDefinitions();
  const section = liveToolListSection(tools);
  for (const tool of tools) {
    assert.ok(section.includes(`- ${tool.name} — `), `${tool.name} is listed`);
    const line = toolLine(tool);
    assert.ok(section.includes(line));
    for (const name of Object.keys(tool.inputSchema?.properties || {})) {
      if (name === "context" || name === "mailbox" || name === "person_said") continue;
      assert.ok(line.includes(`${name}`), `${tool.name} names ${name}`);
    }
  }
  assert.ok(section.includes('`context: "@name"`'), "the shared argument is said once");
  assert.ok(section.includes("`person_said`"), "and so is the person's words, for the sharing judge");
  assert.match(section, /Trust this list over your app's copy/);
  assert.match(section, /reconnected/);
});

test("the full list stays compact", () => {
  // Measured at 9.7 KB for all 49 definitions on 2026-10-15. A jump past this
  // is a description or schema change that made orient heavier for every
  // stale client; look at it before raising the bound. Raised to 12,500 on
  // 2026-10-17 for `notify_me`: the list stood at 11,976 with 54 tools, and
  // one more tool's line is about 220 characters however short its summary.
  // Raised to 13,000 on 2026-10-18 for `search_email` and `read_email`: the
  // list stood at 12,372 with 59 tools, and the two added about 220.
  // Raised to 13,500 on 2026-10-19 for `read_file` and read_email's
  // `attachment`: the list stood at 13,063.
  // Raised to 14,200 on 2026-10-21 for `connect_app` and `slack_api`, the
  // first connector: the list stood at 13,922 with 62 tools.
  // Raised to 14,700 the same day for `app_read` and `app_change`, every app
  // connected through its own MCP server: the list stood at 14,265 with 64.
  // Raised to 15,000 on 2026-10-22 for send_email's and save_email_draft's
  // `attach`, a file Tex downloaded: the list stood at 14,707.
  // Raised to 15,500 on 2026-10-23 for calendar_event's edit and rsvp
  // (new_title, add_guests, remove_guests, reminders, recurrence, all_events,
  // response): the list stood at 15,011 with 70 tools.
  // Raised to 16,300 on 2026-10-26 for search_texts, list_texts and
  // read_texts, which are unlisted (reached through search and fetch) but
  // still defined: the list stood at 15,821 with 74.
  // Raised to 16,600 on 2026-11-15 for `tex_dev`, the Tex developer tool (offered only to people who edit
  // @context-lc's AI setup): the list stood at 16,357 with 76.
  // Raised to 17,000 on 2026-11-23 for read_note's outline, section, lines and full and write_note's section,
  // insert, edits and replace (part reads and writes): the list stood at 16,637 with 76.
  // Raised to 17,600 on 2026-11-25 for set_area (`manage area`: an area's settings, metric, bots, delegate and
  // webhook in one call, asked for by the owner): the list stood at 17,376 with 78.
  // Raised to 17,700 on 2026-11-27 for orient's `check` (a polling bot's cheap check-in, asked for by the owner): the
  // list stood at 17,601 with 78.
  // Raised to 18,000 on 2026-11-29 for `render_page` (fetch with args render: a picture of an app page, asked for by
  // the owner), unlisted but defined, and fetch's args line naming it: the list stood at 17,835 with 79.
  // Raised to 18,100 on 2026-12-01 for read_note's versions and version and write_note's restore (a note's history,
  // asked for by Billy and Grok Bot after a tool save wiped a note): the list stood at 18,005 with 79.
  // Raised to 18,400 on 2026-12-01 for `answer_report` (send answer_report: staff answer a bug report, asked for by
  // Billy): one more tool's line.
  // Raised to 18,700 on 2026-12-01 for `join_workspace` (manage join: answer an invitation, t116, asked for by Billy):
  // the list stood at 18,443 with one more tool.
  // Raised to 19,100 on 2026-12-03 for `list_comments` (fetch comments:, a person's comment items, the doc-collaboration
  // plan's part 1) beside main's staging undo tool: the list stood at 18,869.
  // Raised to 19,400 on 2026-12-05 for `mail_archive` (manage mail_archive: agent mail archived and started fresh, the
  // mail-threading plan's last step): the list stood at 19,126.
  // Raised to 19,900 on 2026-12-06 for `manage_members` (manage members: an owner lists a shared workspace's members,
  // changes a role, removes someone or takes an invitation back, Agent parity): the list stood at 19,617.
  // Raised to 20,300 on 2026-12-07 for `project_ids` (manage project_ids: the owner numbers every project with a stable
  // id, asked for by Dev): the list stood at 20,015.
  // Raised to 20,700 on 2026-12-13 for search_notes' grep, glob, files, regex, case, cursor and limit (search with grep
  // or glob: exact lines and note paths by pattern, asked for by Dev): the list stood at 20,389.
  // Raised to 20,900 on 2026-12-13 for `move_folders` (a move list's folders in one object transaction, SUPA-220),
  // unlisted and refused to clients but defined so its arguments are checked: the list stood at 20,788.
  // SUPA-228 adds 314 characters for project_authority in preview. Keep the
  // existing budget for the default list and bound the opt-in addition.
  const definitions = toolDefinitions();
  const baseline = liveToolListSection(definitions.filter((tool) => tool.name !== "project_authority")).length;
  // Raised to 21,000 on 2026-12-16 for write mail's `escalation` (who a bot may mail, policies/company/mail.md): the
  // list stood at 20,910.
  // Raised to 21,300 on 2026-12-16 for mail_archive's `bot_pairs` (bot-to-bot mail in one note per pair, asked for
  // by Dev2) beside escalation.
  // Raised to 21,400 on 2026-12-23 for a bot picture set with no area (manage area's character and color):
  // the list stood at 21,314.
  // Raised to 21,600 on 2026-12-23 for `asks` (SUPA-292: the asks waiting on someone, with facts to sort them by): the
  // list stood at 21,507.
  // Raised to 21,900 on 2026-12-23 for a standing rule taught through `asks` (SUPA-292: rules and teach, with the rule's
  // ten settings): the list stood at 21,798.
  // Raised to 22,000 the same day for op close and its `reason` (SUPA-292: an assistant closes settled asks).
  // Raised to 22,100 on 2026-12-24 for `mail_pins` (SUPA-292: the chats a person pinned in Agent Mail): one line.
  // Raised to 22,200 on 2026-12-24 for `computer` on manage area (SUPA-316: which lent computer runs a bot): the list
  // stood at 22,100, ten characters of it this argument.
  // `to`, `id`, `do` and `text` on bot_run (SUPA-367: a bot moved to Tex and back, and one thread of its work list acted
  // on) add 18 more, under the same bound.
  // Raised to 22,500 on 2026-12-25 for `feature_flags` (manage flags, asked for by Dev2): one more staff tool's line.
  // asks' `until` and mail_pins' `section`, `note` and `thread` (SUPA-290: Later, sections and Mark as unread, which a
  // person has in the app) are under the same bound: with them the list stands at 22,457.
  // Raised to 22,600 on 2026-12-27 for list_meetings' `person`, `query`, `from` and `to` (SUPA-159: an app asked for the
  // last meeting with somebody had to page through the newest 25): the list stands at 22,543.
  // Raised to 22,800 on 2026-12-27 for `send_to_human` (SUPA-493, asked for by the owner): one tool's line, and `creed`, `why`
  // and `draft` on mail: the list stands at 22,786.
  // Raised to 22,900 on 2026-12-28 for `seat_check` (a project step checked by a fresh subagent for a seat): the list
  // stands at 22,857.
  // Raised to 23,000 the same day for `ask_lead` (a stuck bot's question, for its lead or a stand-in): it stands at 22,948.
  // Raised to 23,100 the same day for `convert_pages` (SUPA-286: an owner turns the workspace's pages into notes): one
  // tool's line on top of main's 22,857.
  // Raised to 23,700 after rebasing onto current main for `usage_pools` (SUPA-240: the company's AI plans and which one
  // each bot runs on, whose ten operations take their own arguments): one tool's line on top of `convert_pages`; the
  // list stands at 23,604.
  assert.ok(baseline < 23_700, `the list is ${baseline}`);
  // Raised to 520 on 2026-12-16 for position reviews (SUPA-236: project_authority request, revise, and vote on rv- ids
  // with topic, revision, require, holds, reserved, under and key): the addition stood at 511.
  // Raised to 620 on 2026-12-16 for `simulate` (project_authority simulate: the organization simulator on the workspace's
  // own policies and chart, with seed, hours, perDay and a what-if fork, asked for by Dev2): the addition stood at 607.
  // Raised to 640 the same day for chart's `seats` (the seat settings panel's held seats and bot card paths, asked for
  // by Dev2).
  // Raised to 660 on 2026-12-22 for `withdraw` (SUPA-236: the requester withdraws a position review over MCP): the
  // addition stood at 650.
  // Raised to 690 the same day for request's `note` and `thread` (SUPA-236: what a review is about, shown in the review
  // pane): the addition stood at 682.
  // Raised to 710 on 2026-12-22 for owed's `next` (SUPA-292: the owed list past its first 200): the addition stood at 697.
  assert.ok(liveToolListSection(definitions).length - baseline <= 710);
});

/* -------------------------------------------------------------------------- */
/* Through the worker                                                         */
/* -------------------------------------------------------------------------- */

const S3_ENDPOINT = "https://s3.example-live-tools.test";
const token = (label) => `cat_live_${label.padEnd(12, "_")}${"0".repeat(24)}`;
const STALE = token("stale");
const CURRENT = token("current");
const READ_ONLY = token("readonly");
const TEAM = token("team");
const OWNER = token("owner");
const UNKNOWN = token("unknown");
const ACROSS = token("across");
const CODEX = token("codex");
// Never sent tools/list, so it stays stale whichever tests ran first: the
// listing test stamps STALE with today, and news dated before today then
// drops out, so a check on STALE after it passed only on the news's own day.
const NEVER_LISTED = token("neverlisted");
const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };
const OLDEST = TOOL_NEWS[TOOL_NEWS.length - 1];

let restoreS3;
let restoreControlPlane;
after(() => {
  restoreControlPlane?.();
  restoreS3?.();
});

before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  restoreControlPlane = controlPlane.install();
  controlPlane.addWorkspace("ws_live", "live", {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket: "live-tools",
    accessKeyId: "AKIAEXAMPLEEXAMPLELT",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLELT",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  });
  s3.bucketFor("live-tools").set("index.md", { body: "# Front page", etag: "i0" });
  // A copied tree for each workspace, so orient can draw its map.
  controlPlane.serveTreesFrom(undefined, { s3 });
  const longAgo = Date.parse(`${OLDEST.date}T00:00:00Z`) - 30 * DAY;
  const grant = (accessToken, extra) => controlPlane.addGrant({ workspaceId: "ws_live", accessToken, ...extra });
  await grant(STALE, { toolsListedAt: longAgo });
  await grant(CURRENT, { toolsListedAt: Date.now() + DAY });
  await grant(READ_ONLY, { toolsListedAt: longAgo, scopes: ["context:read"] });
  await grant(TEAM, { toolsListedAt: longAgo, scopes: ["context:read", "context:write"] });
  await grant(OWNER, { toolsListedAt: longAgo, scopes: ["context:read", "context:write", "context:private"] });
  await grant(UNKNOWN, { userId: "user_unknown" });
  await grant(CODEX, { toolsListedAt: longAgo, clientName: "Codex", userId: "user_codex" });
  await grant(NEVER_LISTED, { toolsListedAt: longAgo, userId: "user_never_listed" });
  controlPlane.addWorkspace("ws_live_other", "liveother", {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket: "live-tools-other",
    accessKeyId: "AKIAEXAMPLEEXAMPLELO",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLELO",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  });
  s3.bucketFor("live-tools-other").set("index.md", { body: "# Theirs", etag: "o0" });
  await grant(ACROSS, {
    toolsListedAt: longAgo,
    userId: "user_across",
    alsoMemberOf: [{ workspaceId: "ws_live_other", role: "member" }],
  });
});

async function rpc(accessToken, method, params) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    env,
    ctx
  );
  const body = JSON.parse(await response.text());
  await settle();
  return body;
}

const orient = async (accessToken, args = {}) =>
  (await rpc(accessToken, "tools/call", { name: "orient", arguments: args }))?.result?.content?.[0]?.text || "";

/** The tool names the live list lists, in order: the lines that start at column 0. */
function listedNames(text) {
  const at = text.indexOf(HEADING);
  if (at === -1) return null;
  const section = text.slice(at).split("\n## ")[0];
  return [...section.matchAll(/^- ([a-z_]+) — /gm)].map((match) => match[1]);
}

test("a stale client gets the news, then the list, ahead of the workspaces", async () => {
  const text = await orient(STALE);
  const news = text.indexOf("## New in Context's tools");
  const list = text.indexOf(HEADING);
  assert.ok(news > 0 && list > news, "after what changed");
  assert.ok(list < text.indexOf(WORKSPACES));
  assert.match(text, /- write — .*\n {2}action: string · path: string · content: string · expected_etag: string · args: object/);
});

test("it lists exactly what tools/list offers the same connection, in the same order", async () => {
  for (const accessToken of [STALE, READ_ONLY, TEAM, OWNER]) {
    const offered = (await rpc(accessToken, "tools/list", {}))?.result?.tools?.map((tool) => tool.name);
    assert.ok(offered?.length > 0);
    // Listing stamps the grant; orient with `tools: true` still shows the list.
    assert.deepEqual(listedNames(await orient(accessToken, { tools: true })), offered);
  }
});

test("a read-only connection is not listed a tool that writes", async () => {
  const text = await orient(READ_ONLY, { tools: true });
  const names = listedNames(text);
  assert.ok(names.includes("search"));
  assert.ok(!names.includes("write"));
  assert.ok(!names.includes("manage"));
  assert.ok(!text.includes("### write"), "and no action of a tool it may not call");
});

test("an action whose tool is private-tier only is named to the owner alone", async () => {
  const team = await orient(TEAM, { tools: true });
  assert.ok(!team.includes("  - share_link — "), "a team connection is not told of share_link");
  assert.ok(team.includes("  - move — "), "but it is told of what it may call");
  const owner = await orient(OWNER, { tools: true });
  assert.ok(owner.includes("  - share_link — "), "the owner is: the filter is the tier and not the renderer");
});

test("an unlisted tool is not listed here either", async () => {
  assert.ok(!listedNames(await orient(OWNER, { tools: true })).includes("create_form"));
});

test("a current client gets the one line, and the list when it asks", async () => {
  const text = await orient(CURRENT);
  assert.ok(!text.includes(HEADING));
  assert.ok(!text.includes("## New in Context's tools"));
  assert.ok(text.includes(SIX_TOOLS_LINE));
  const asked = await orient(CURRENT, { tools: true });
  assert.ok(asked.includes(HEADING));
  assert.ok(!asked.includes(SIX_TOOLS_LINE));
});

test("an unknown listing time gets the line, never a guess that the copy is current", async () => {
  const text = await orient(UNKNOWN);
  assert.ok(!text.includes(HEADING));
  assert.ok(text.includes(SIX_TOOLS_LINE));
  assert.ok(!text.includes("is current."));
});

test("orient addressed to another workspace lists this connection's tools", async () => {
  const offered = (await rpc(ACROSS, "tools/list", {}))?.result?.tools?.map((tool) => tool.name);
  const text = await orient(ACROSS, { context: "@liveother", tools: true });
  assert.ok(text.startsWith("# Context"), "orient answered there rather than refusing");
  assert.deepEqual(listedNames(text), offered);
});

test("tools sent as text by a client that does not know its type still works", async () => {
  // How Claude Code sent it on production, holding an orient with no `tools`.
  assert.ok((await orient(CURRENT, { tools: "true" })).includes(HEADING));
});

test("apps known to drop arguments their copy does not show are recognised by name", () => {
  for (const name of ["Codex", "codex-mcp-client", "OpenAI Codex CLI"]) assert.equal(appDropsUnknownArguments(name), true, name);
  for (const name of ["Claude", "ChatGPT", "Cursor", "", null, undefined]) assert.equal(appDropsUnknownArguments(name), false, String(name));
});

test("each app is told its own way to load today's tools", () => {
  assert.match(refreshStep("ChatGPT"), /Settings › Connectors › Context › Refresh/);
  assert.match(refreshStep("Codex"), /^In Codex/);
  assert.match(refreshStep("OpenAI Codex CLI"), /^In Codex/, "Codex before ChatGPT: both are OpenAI's");
  assert.match(refreshStep("claude-code"), /^In Claude Code/);
  assert.match(refreshStep("Claude"), /remove the Context connector and add it again/);
  for (const name of ["Cursor", "cursor-vscode", "Grok Build", "grok-build"]) assert.match(refreshStep(name), /In Grok Build \(formerly Cursor\), restart the app/, name);
  assert.doesNotMatch(refreshStep("Grok Bot"), /Grok Build/);
  assert.match(refreshStep("Something else"), /Reconnect Context in your app/);
  assert.match(refreshStep(null), /Reconnect Context in your app/);
});

test("most apps are told to pass unlisted arguments, with reconnecting as the way out", async () => {
  const text = await orient(NEVER_LISTED);
  const list = text.slice(text.indexOf(HEADING));
  assert.match(list, /Pass arguments exactly as listed here, even where your copy does not show them\./);
  assert.match(list, /refuses one or seems to ignore it, ask the person to reconnect\. .*Reconnect Context in your app/);
  assert.ok(!/drops/.test(list));
});

test("Codex, which drops arguments its copy does not show, is told to reconnect instead", async () => {
  const text = await orient(CODEX);
  const news = text.slice(text.indexOf("## New in Context's tools"), text.indexOf(HEADING));
  const list = text.slice(text.indexOf(HEADING), text.indexOf(WORKSPACES));
  for (const section of [news, list]) {
    assert.match(section, /Your app drops any argument its own copy of a tool does not show/);
    assert.match(section, /In Codex, reconnect Context or start a new session\./);
    assert.ok(!/even where your copy/.test(section), "never told to pass what will be dropped");
  }
  assert.ok(listedNames(text).includes("write"), "the list is still there, as the reason to reconnect");
});

test("tools must be a boolean", async () => {
  const body = await rpc(CURRENT, "tools/call", { name: "orient", arguments: { tools: "yes" } });
  assert.equal(body?.result?.isError, true);
});
