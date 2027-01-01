// `orient { area }` and `orient { for }` (`src/areas/area.js`): a bot that
// holds an area orients in that area alone, and a person's delegate in every
// area they hold (the owner, 2026-11-25). Read at the connection's own
// clearance: an area it cannot see answers exactly like one that is missing.
import { ENABLEMENT_KEY } from "../src/plugins/enablement.js";
import { areasOnFile } from "./helpers/areasOn.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { toolOrient } from "../src/orient/tool.js";
import { callTool } from "../src/tools/dispatch.js";
import { PRE_PARSED_RULES, PRIVACY_KEY } from "../src/privacy/engine.js";
import { areaSeatsSection } from "../src/areas/area.js";
import { AREA_ORG } from "../src/orient/areaOrg.js";
import { connectedBlock } from "../src/orient/workspaces.js";
import { parsePrivacyManifest } from "../src/privacy/engine.js";

const AREAS_ON = { etag: "on", text: async () => areasOnFile() };
const HOUR = 60 * 60 * 1000;
const at = (hoursAgo) => new Date(Date.now() - hoursAgo * HOUR);

const PROPS = {
  "areas/about.md": { properties: { agents: ["Finance"] } },
  "areas/finance/about.md": {
    properties: { owner: "Finance", modes: ["Manager", "Doer"], metrics: ["Monthly cost · target under $600"], approvals: ["Spending over $20 needs the owner's approval."] },
    lede: "Keeps the company's spending in check.",
  },
  "areas/finance/payroll/about.md": { properties: { metrics: ["Payroll on time"] } },
  "areas/engineering/about.md": { properties: { owner: "@nora", delegate: "Pipeline", modes: ["Visionary"], approvals: ["Merging to main"] } },
  // An old helper line under a bot owner names nobody: a bot owns outright.
  "areas/support/about.md": { properties: { owner: "Finance", helper: "Pipeline" } },
  "areas/secret/about.md": { properties: { owner: "@nora" } },
  "projects/budget-2027/about.md": { properties: { area: "areas/finance", status: "In progress", owner: "@nora" } },
  "projects/payroll-run/about.md": { properties: { area: "Areas/Finance/Payroll/", status: "Not started" } },
  "projects/old-audit/about.md": { properties: { area: "areas/finance", status: "Done" } },
  "projects/secret-deal/about.md": { properties: { area: "areas/finance", status: "In progress" } },
  "projects/finance-x/about.md": { properties: { area: "areas/financeX", status: "In progress" } },
  "projects/website/about.md": { properties: { area: "areas/engineering" } },
};

const ENTRIES = [
  ["areas/about.md", 50],
  ["areas/finance/about.md", 40],
  ["areas/finance/grok-usage-log.md", 1],
  ["areas/finance/budget.md", 5],
  ["areas/finance/payroll/about.md", 30],
  ["areas/finance/mail/nora.md", 2],
  ["areas/finance/mail/pipeline.md", 3],
  ["areas/engineering/about.md", 40],
  ["areas/support/about.md", 40],
  ["areas/secret/about.md", 40],
  ["areas/secret/plan.md", 40],
  ["projects/budget-2027/about.md", 10],
  ["projects/website/about.md", 10],
  ["projects/payroll-run/about.md", 10],
  ["projects/old-audit/about.md", 10],
  ["projects/secret-deal/about.md", 10],
  ["projects/finance-x/about.md", 10],
].map(([key, hours]) => ({ key, uploaded: at(hours) }));

function store() {
  return {
    treeEntries: async () => ENTRIES,
    treeFacts: async (request) => {
      if (request.ask === "jobs") return { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] };
      if (request.ask === "props") {
        return {
          served: true,
          props: request.paths.filter((path) => PROPS[path]).map((path) => ({ path, props: JSON.stringify(PROPS[path]) })),
        };
      }
      return { served: false };
    },
  };
}

const MANIFEST =
  "---\nrole: privacy-manifest\nversion: 1\n---\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\n" +
  "default_visibility: private\n\nfolder_defaults:\n  areas: team\n  projects: team\n  projects/secret-deal: private\n  areas/secret: private\n\nnote_overrides:\n  # none\n" +
  "```\n\n<!-- END BRAIN PRIVACY RULES -->\n";
const { rules: RULES, overrides: OVERRIDES } = parsePrivacyManifest(MANIFEST);
const text = (result) => result.content.map((part) => part.text).join("\n");

test("orient area names the seat, what its modes ask, its notes, mail, projects and where to write", async () => {
  const result = await toolOrient(store(), "team", RULES, OVERRIDES, { area: "areas/finance" });
  assert.equal(result.isError, undefined);
  const out = text(result);
  assert.match(out, /^# Area: Finance \(`areas\/finance\/`\)/);
  assert.match(out, /Keeps the company's spending in check\./);
  assert.match(out, /- Owner: Finance\n/);
  assert.match(out, /- Modes: Manager, Doer/);
  assert.match(out, /- Metric: Monthly cost · target under \$600/);
  assert.match(out, /Spending over \$20 needs the owner's approval\./);
  assert.match(out, /- Manager: Makes sure the work gets done at high quality/);
  assert.match(out, /Visionary is not yours here/);
  // Newest note first; mail and the seat itself are not listed as notes.
  const notes = out.slice(out.indexOf("## Notes in this area"), out.indexOf("## Sub-areas"));
  assert.ok(notes.indexOf("grok-usage-log.md") < notes.indexOf("budget.md"));
  assert.doesNotMatch(notes, /mail\/nora\.md|about\.md/);
  // A sub-area with its seat (held through this one) and its metric; the area's own metric is said with its value.
  assert.match(out, /- areas\/finance\/payroll\/ — owner none \(held through areas\/finance\/\) · mail `areas\/finance\/payroll\/mail\/` · orient \{ area: "areas\/finance\/payroll" \}\n  - Metric: Payroll on time \(no target set\)/);
  assert.match(out, /## Mail\n- areas\/finance\/mail\/nora\.md[\s\S]*- areas\/finance\/mail\/pipeline\.md/);
  // In progress first, with counts by group; a sub-area's project is counted and says which it serves.
  const projects = out.slice(out.indexOf("## Projects attached"), out.indexOf("## Where to write"));
  assert.match(projects, /## Projects attached to this area\n1 in progress, 1 not started, 1 done\.\n- projects\/budget-2027\/ — In progress, @nora\n/);
  assert.match(projects, /- projects\/payroll-run\/ — Not started, serves Areas\/Finance\/Payroll\n- projects\/old-audit\/ — Done/);
  // Another area, a sibling whose name only starts the same, and a project this connection cannot see are never listed.
  assert.doesNotMatch(projects, /projects\/website|finance-x|secret-deal/);
  assert.match(projects, /manage \{ action: "area", args: \{ area: "areas\/finance", attach: "projects\/<name>" \} \}/);
  assert.match(out, /New projects: `projects\/<name>\/`, with `area: areas\/finance`/);
});

test("the owner, who can see the private project, has it counted", async () => {
  const out = text(await toolOrient(store(), "private", RULES, OVERRIDES, { area: "areas/finance" }));
  assert.match(out, /2 in progress, 1 not started, 1 done\./);
  assert.match(out, /projects\/secret-deal\//);
});

test("a sub-area with no owner of its own says whose it is through the area above", async () => {
  const out = text(await toolOrient(store(), "team", RULES, OVERRIDES, { area: "areas/finance/payroll/" }));
  assert.match(out, /- Owner: Finance \(held through areas\/finance\)/);
});

test("an area this connection cannot see answers exactly like one that does not exist", async () => {
  const hidden = await toolOrient(store(), "team", RULES, OVERRIDES, { area: "areas/secret" });
  const missing = await toolOrient(store(), "team", RULES, OVERRIDES, { area: "areas/nothing" });
  assert.equal(hidden.isError, true);
  assert.equal(text(hidden).replace("areas/secret", "X"), text(missing).replace("areas/nothing", "X"));
  // The owner sees it.
  assert.equal((await toolOrient(store(), "private", RULES, OVERRIDES, { area: "areas/secret" })).isError, undefined);
});

test("orient for lists every area a person holds, with modes, and never one the connection cannot see", async () => {
  const out = text(await toolOrient(store(), "team", RULES, OVERRIDES, { for: "nora" }));
  assert.match(out, /^# Areas nora holds/);
  assert.match(out, /## Engineering \(`areas\/engineering\/`\) — owner\n- Modes: Visionary/);
  assert.doesNotMatch(out, /secret/i);
  assert.match(out, /- Visionary: Sets the direction/);
  const bot = text(await toolOrient(store(), "team", RULES, OVERRIDES, { for: "Finance" }));
  assert.match(bot, /## Finance \(`areas\/finance\/`\) — owner/);
  assert.doesNotMatch(bot, /Payroll/);
});

test("an area's one delegate acts for its person owner, and orient for the bot lists it as acting for them", async () => {
  // The owner, 2026-11-25: "1 delegate per area please"; a bot-owned area has none.
  const area = text(await toolOrient(store(), "team", RULES, OVERRIDES, { area: "areas/engineering" }));
  assert.match(area, /- Acts for the owner: Pipeline \(acts for @nora here/);
  const bot = text(await toolOrient(store(), "team", RULES, OVERRIDES, { for: "Pipeline" }));
  assert.match(bot, /## Engineering \(`areas\/engineering\/`\) — acting for @nora/);
  assert.match(bot, /Needs @nora's approval first: Merging to main/);
  assert.doesNotMatch(bot, /Support/);
  assert.doesNotMatch(text(await toolOrient(store(), "team", RULES, OVERRIDES, { area: "areas/support" })), /Acts for the owner|Executive assistant/);
});

test("the bot a person's own card names is their executive assistant; any other bot only acts for them", async () => {
  // Seyi, 2026-12-23: "delegate has been replaced by executive assistant". Wording only: the lines and routing are the same.
  const carded = (delegate) => {
    const base = store();
    return {
      ...base,
      treeEntries: async () => [...(await base.treeEntries()), { key: "areas/people/nora.md", uploaded: at(1) }],
      treeFacts: async (request) => {
        const answer = await base.treeFacts(request);
        if (request.ask !== "props" || !request.paths.includes("areas/people/nora.md")) return answer;
        return { ...answer, props: [...answer.props.filter(({ path }) => path !== "areas/people/nora.md"), { path: "areas/people/nora.md", props: JSON.stringify({ properties: { kind: "person", delegate } }) }] };
      },
    };
  };
  const ask = async (delegate, args) => text(await toolOrient(carded(delegate), "team", RULES, OVERRIDES, args));
  // The area's line may say more than the card does: `Pipeline · Main assistant` is Pipeline.
  assert.match(await ask("Pipeline · Main assistant", { area: "areas/engineering" }), /- Executive assistant: Pipeline \(acts for @nora here/);
  assert.match(await ask("Pipeline", { for: "Pipeline" }), /— executive assistant, acting for @nora/);
  assert.match(await ask("Pipeline", { about: "roster" }), /owner @nora, executive assistant Pipeline \(ask Pipeline first\)/);
  assert.match(await ask("Rex", { area: "areas/engineering" }), /- Acts for the owner: Pipeline \(acts for @nora here/);
  assert.match(await ask("Rex", { for: "Pipeline" }), /— acting for @nora/);
});

test("an app that drops new arguments can ask the same with about", async () => {
  const byAbout = text(await toolOrient(store(), "team", RULES, OVERRIDES, { about: "area areas/finance" }));
  assert.match(byAbout, /^# Area: Finance/);
  const forAbout = text(await toolOrient(store(), "team", RULES, OVERRIDES, { about: "for @nora" }));
  assert.match(forAbout, /^# Areas @nora holds/);
});

test("the overview says who holds each area, the acting bot first, and to mail the area that owns a problem", async () => {
  // The owner, 2026-11-25: agents should know who can help, "like reporting a slow CI to the Devops Area", and
  // "always reach out to delegate first".
  const out = await areaSeatsSection(store(), "team", RULES, OVERRIDES, AREA_ORG);
  assert.match(out, /^Who holds each area:\n/);
  assert.match(out, /- `areas\/engineering\/` — owner @nora, Pipeline acting for them \(ask Pipeline first\) · mail `areas\/engineering\/mail\/`/);
  assert.match(out, /- `areas\/finance\/` — owner Finance · mail `areas\/finance\/mail\/`/);
  // A bot owner's old helper line names no delegate; an area with no owner line is not listed.
  assert.match(out, /- `areas\/support\/` — owner Finance · mail/);
  assert.doesNotMatch(out, /payroll|areas\/about/);
  assert.match(out, /slow CI for a DevOps area/);
  assert.match(out, /write \{ action: "mail", path, args: \{ text, to, topic \} \}/);
  assert.match(out, /The bot acting for its owner is alerted first; go to its owner only when no bot does, or for what its approvals name/);
  // An area this connection cannot see is never named; its owner sees it.
  assert.doesNotMatch(out, /secret/);
  assert.match(await areaSeatsSection(store(), "private", RULES, OVERRIDES, AREA_ORG), /`areas\/secret\/` — owner @nora/);
  // Said in the connected workspace's block, after its folders.
  const block = connectedBlock({ entry: null, page: null, survey: { total: 1, rootNotes: [], folders: [], recent: [], captured: [] }, areaSeats: out });
  assert.match(block, /Who holds each area:/);
});

test("no seats, or a map that cannot be read, says nothing", async () => {
  assert.equal(await areaSeatsSection({ treeEntries: async () => [{ key: "notes.md", uploaded: at(1) }], treeFacts: async () => ({ served: false }) }, "team", RULES, OVERRIDES, AREA_ORG), "");
  assert.equal(await areaSeatsSection({ treeEntries: async () => { throw new Error("down"); } }, "team", RULES, OVERRIDES, AREA_ORG), "");
  assert.equal(await areaSeatsSection({}, "team", RULES, OVERRIDES, AREA_ORG), "");
});

test("orient area lists the area's routines, its bot's budget, the other bots, and that bots talk only in mail", async () => {
  // The owner, 2026-11-25: routines are the area's and Context runs them; a bot's person caps its week per area; bots
  // talk to each other only in Context mail.
  const props = {
    ...PROPS,
    "bots/finance/about.md": { properties: { bot: "grok", holder: "Finance", belongs_to: "@nora", works_in: ["areas/finance · 20%"] } },
    "areas/bots/pipeline/about.md": { properties: { bot: "grok", holder: "Pipeline", belongs_to: "@kim" } },
  };
  const entries = [
    ...ENTRIES,
    { key: "areas/finance/routines/weekly/close-the-books.md", uploaded: at(1) },
    { key: "areas/finance/routines/someday/maybe.md", uploaded: at(1) },
    { key: "bots/finance/about.md", uploaded: at(1) },
    { key: "areas/bots/pipeline/about.md", uploaded: at(1) },
  ];
  const base = store();
  const withBots = {
    ...base,
    treeEntries: async () => entries,
    treeFacts: async (request) =>
      request.ask === "props"
        ? { served: true, props: request.paths.filter((path) => props[path]).map((path) => ({ path, props: JSON.stringify(props[path]) })) }
        : base.treeFacts(request),
    objectBots: {
      state: async () => ({
        week: "2026-11-23",
        routines: [{ path: "areas/finance/routines/weekly/close-the-books.md", area: "areas/finance", nextAt: Date.parse("2026-11-30T14:00:00Z"), lastAt: Date.parse("2026-11-23T14:00:00Z"), outcome: "sent", answeredAt: null }],
        usage: [{ bot: "finance", area: "areas/finance", used: 12 }],
      }),
    },
  };
  const out = text(await toolOrient(withBots, "team", RULES, OVERRIDES, { area: "areas/finance" }));
  assert.match(out, /## Routines\n- areas\/finance\/routines\/weekly\/close-the-books\.md — next 2026-11-30T14:00:00Z; sent 2026-11-23T14:00:00Z, not answered yet/);
  assert.match(out, /maybe\.md — won't run: "someday" isn't a schedule/);
  assert.match(out, /a bot never sets up its own/);
  assert.match(out, /## Budget\nFinance may spend 20% of its weekly usage here; it has said it used 12% \(week of 2026-11-23\)\. 8% is left\./);
  // The routines folder is not a sub-area or a note of the area's own.
  assert.doesNotMatch(out, /routines\/about\.md/);
  assert.match(out, /Anything for another position or bot: mail to it in `inbox\/mail\/direct`.*never an area.s mail \(areas take no mail\), never your own app.s messages or tasks/);

  const held = text(await toolOrient(withBots, "team", RULES, OVERRIDES, { for: "Finance" }));
  assert.match(held, /Waiting for your answer: areas\/finance\/routines\/weekly\/close-the-books\.md/);
  assert.match(held, /Budget: 20% of your week; 12% used this week/);
  assert.match(held, /## Other bots here\n- Pipeline \(@kim's\)/);
  assert.doesNotMatch(held, /## Other bots here\n[^#]*- Finance \(/);
  assert.match(held, /Mail written to you outside any area is in `bots\/finance\/mail\/`/);
});

test("orient about roster: who holds each area and which bots work here, read at the connection's clearance", async () => {
  // Dev, 2026-11-27: Tex was "oblivious to the new bots, area charter flow, and mailing flow"; Tex reads this per workspace.
  const out = text(await toolOrient(store(), "team", RULES, OVERRIDES, { about: "roster" }));
  assert.match(out, /^Who holds each area:\n/);
  assert.match(out, /- `areas\/engineering\/` — owner @nora, Pipeline acting for them \(ask Pipeline first\)/);
  assert.match(out, /## Other bots here/);
  assert.doesNotMatch(out, /secret/);
  assert.match(text(await toolOrient(store(), "private", RULES, OVERRIDES, { about: "roster" })), /`areas\/secret\/` — owner @nora/);
});

test("orient about roster says when each bot last checked in and what waits for it, from the workspace object", async () => {
  // Dev, 2026-11-28: an agent reads bot health itself rather than asking a person to open each bot's card.
  const props = {
    ...PROPS,
    "areas/bots/finance/about.md": { properties: { bot: "grok", holder: "Finance", belongs_to: "@nora" } },
    "areas/bots/pipeline/about.md": { properties: { bot: "grok", holder: "Pipeline", belongs_to: "@kim" } },
  };
  const base = store();
  const withState = (state) => ({
    ...base,
    treeEntries: async () => [...ENTRIES, { key: "areas/bots/finance/about.md", uploaded: at(1) }, { key: "areas/bots/pipeline/about.md", uploaded: at(1) }],
    treeFacts: async (request) =>
      request.ask === "props"
        ? { served: true, props: request.paths.filter((path) => props[path]).map((path) => ({ path, props: JSON.stringify(props[path]) })) }
        : base.treeFacts(request),
    objectBots: { state: async () => state },
  });
  const served = { week: "2026-11-23", routines: [], usage: [], checks: [{ bot: "finance", at: Date.parse("2026-11-28T01:20:00Z") }], inbox: [{ bot: "finance", count: 2 }] };
  const out = text(await toolOrient(withState(served), "team", RULES, OVERRIDES, { about: "roster" }));
  assert.match(out, /- Finance \(@nora's\)[^\n]* — offline \(missed \d+ checks\), last check-in 2026-11-28T01:20:00Z; 2 asks waiting for its answer/);
  assert.match(out, /- Pipeline \(@kim's\)[^\n]* — never checked in/);
  // Where the object did not answer, nothing is said about check-ins rather than "never".
  const unserved = text(await toolOrient(withState(null), "team", RULES, OVERRIDES, { about: "roster" }));
  assert.doesNotMatch(unserved, /last check-in|never checked in/);
});

test("orient about roster states each bot's card and presence: runtime, cadence, same-owner backup, online, offline, paused", async () => {
  // Agent mail v2, change 7 (Seyi, 2026-12-05): every check is a heartbeat; three missed checks is offline; a paused bot
  // is paused, not offline; a backup is the same owner's bot, never another person's.
  const props = {
    ...PROPS,
    "areas/bots/finance/about.md": { properties: { bot: "claude", holder: "Finance", belongs_to: "@nora", checks_every: "15 min", backup: "Ledger" } },
    "areas/bots/ledger/about.md": { properties: { bot: "claude", holder: "Ledger", belongs_to: "@nora", backup: "Pipeline" } },
    "areas/bots/pipeline/about.md": { properties: { bot: "grok", holder: "Pipeline", belongs_to: "@kim", paused: true } },
    // Context managed (Dev, 2026-12-13): no check-in cadence; offline only when mail waited unread past its batch and a run.
    "areas/bots/scout/about.md": { properties: { bot: "claude", holder: "Scout", belongs_to: "@nora", runs_on: "cloudflare", harness: "claude-code" } },
    "areas/bots/stall/about.md": { properties: { bot: "claude", holder: "Stall", belongs_to: "@nora", runs_on: "cloudflare", harness: "claude-code" } },
  };
  const base = store();
  const cards = Object.keys(props).filter((path) => path.startsWith("areas/bots/"));
  const now = Date.now();
  const state = {
    week: "2026-11-23",
    routines: [],
    usage: [],
    // Finance checks every 15 min and last checked 40 min ago: two missed, still online. Ledger keeps the default 15 min
    // and last checked 46 min ago: three missed, offline. Pipeline is paused, so a stale check doesn't make it offline.
    checks: [
      { bot: "finance", at: now - 40 * 60_000 },
      { bot: "ledger", at: now - 46 * 60_000 },
      { bot: "pipeline", at: now - 5 * 24 * 60 * 60_000 },
      { bot: "scout", at: now - 3 * 60 * 60_000 },
      { bot: "stall", at: now - 3 * 60 * 60_000 },
    ],
    inbox: [
      { bot: "scout", count: 1, asks: 1, unread: 1, unreadSince: now - 10 * 60_000 },
      { bot: "stall", count: 1, asks: 1, unread: 1, unreadSince: now - 50 * 60_000 },
    ],
  };
  const withState = {
    ...base,
    treeEntries: async () => [...ENTRIES, ...cards.map((key) => ({ key, uploaded: at(1) }))],
    treeFacts: async (request) =>
      request.ask === "props"
        ? { served: true, props: request.paths.filter((path) => props[path]).map((path) => ({ path, props: JSON.stringify(props[path]) })) }
        : base.treeFacts(request),
    objectBots: { state: async () => state },
  };
  const out = text(await toolOrient(withState, "team", RULES, OVERRIDES, { about: "roster" }));
  assert.match(out, /- Finance \(@nora's\)[^\n]*; loop, checks every 15 min, backup Ledger — online, last check-in /);
  assert.match(out, /- Ledger \(@nora's\)[^\n]*; loop, checks every 15 min, backup Pipeline refused \(not @nora's bot\) — offline \(missed 3 checks\), last check-in /);
  assert.match(out, /- Pipeline \(@kim's\)[^\n]*; webhook, woken by its webhook — paused, last check-in /);
  assert.doesNotMatch(out, /^- Pipeline[^\n]*offline/m);
  assert.match(out, /- Scout \(@nora's\)[^\n]*; Context managed, runs when mail arrives — online, last check-in /);
  assert.match(out, /- Stall \(@nora's\)[^\n]*; Context managed, runs when mail arrives — offline \(mail unread since [^)]*, no run picked it up\), last check-in /);
});

// Poke, 2026-11-28: "the orient topic "webhook" does not exist ... A bot looking for webhook help has nowhere to start".
test("orient about bots is one setup guide for any bot, with the webhook's exact signature and a section per app", async () => {
  const { signHook } = (await import("../../../packages/shared/src/botHooks.cjs")).default;
  const out = text(await toolOrient(store(), "team", RULES, OVERRIDES, { about: "bots" }));
  assert.match(out, /^# Setting up a bot in Context/);
  assert.match(out, /x-context-signature: v1=<hex HMAC-SHA256\(signing key, "<timestamp>\.<raw body>"\)>/);
  // What the guide says is signed is what Context signs.
  const key = "ctxbot_" + "a".repeat(64);
  const { createHmac } = await import("node:crypto");
  assert.equal(await signHook(key, "1700000000", "{}"), createHmac("sha256", key).update("1700000000.{}").digest("hex"));
  for (const app of ["## Grok bot", "## Poke", "## Muse", "## Instinct", "## Hermes bot", "## Antigravity thread"]) assert.ok(out.includes(app), app);
  // Claude Projects are no longer offered (Dev, 2026-12-12).
  assert.doesNotMatch(out, /## Claude Project/);
  assert.match(out, /401 or 403: Context reached your receiver and it refused the call/);
  // Sandboxes' curl turns a picture's bytes into text (2026-11-29): the guide sends bots to the Node helper instead.
  assert.match(out, /node scripts\/context-image-upload\.mjs meta <file>/);
  assert.match(out, /CONTEXT_IMAGE_UPLOAD_TOKEN=<token> node scripts\/context-image-upload\.mjs put <file> <url>/);
  assert.doesNotMatch(out, /base64 < <file> \| curl/);
  assert.equal(text(await toolOrient(store(), "team", RULES, OVERRIDES, { about: "webhook" })), out);
  const poke = text(await toolOrient(store(), "team", RULES, OVERRIDES, { about: "bots poke" }));
  assert.match(poke, /^## Poke/);
  assert.match(poke, /poke\.com\/api\/v1\/inbound\/api-message/);
  assert.match(poke, /No relay routine and no schedule/);
  assert.doesNotMatch(poke, /## Grok bot/);
  // Hermes has its own section since 2026-12-04 (Dev2: "make one for Hermes Bots, Claude Projects, Antigravity Threads").
  assert.match(text(await toolOrient(store(), "team", RULES, OVERRIDES, { about: "bots hermes" })), /^## Hermes bot \(bot: hermes\)/);
  assert.match(text(await toolOrient(store(), "team", RULES, OVERRIDES, { about: "bots codex" })), /no guide of its own for "codex"[\s\S]*# Setting up a bot/);
});

test("orient { area, all: true } through the tool call lists closed threads too", async () => {
  // Found on the PR 185 preview: the dispatcher dropped `all`, so the area's view stayed open-only.
  const closed = { id: "t_aaaa", kind: "note", from: "billy", to: "everyone", topic: "Old thing", excerpt: "x", state: "closed", waitingOn: null, since: new Date().toISOString(), lastAt: new Date().toISOString(), replies: 0, closedBy: "billy", reason: "done", auto: false };
  const asked = [];
  const withMail = {
    ...store(),
    // The dispatcher lists the tree through the control plane's manifest (`servedListing.cjs`).
    treeManifest: async () => ({ served: true, entries: ENTRIES.map(({ key, uploaded }) => ({ path: key, size: 10, updatedAt: uploaded.getTime() })), cursor: null }),
    get: async (key) => (key === PRIVACY_KEY ? { etag: "p1", [PRE_PARSED_RULES]: { rules: RULES, overrides: OVERRIDES } } : key === ENABLEMENT_KEY ? AREAS_ON : null),
    objectMail: { threads: async (prefixes, { all }) => (asked.push(all), { notes: all ? [{ path: "areas/finance/mail/nora.md", folder: prefixes[0], threads: [closed] }] : [], truncated: false }) },
  };
  const out = text(await callTool("orient", { area: "areas/finance", all: true }, withMail, "team"));
  assert.deepEqual(asked, [true]);
  assert.match(out, /## Mail threads \(all, as of/);
  assert.match(out, /- t_aaaa Old thing — billy, closed/);
});

const APPROVAL_DEFAULT = "policies.md";
const APPROVAL_OVERRIDE = "policies/finance/release.md";
const approvalMarkdown = (count) => [
  "---", "area: finance", "decision: release", `bot_approvals: ${count}`,
  "eligible_positions: [maintainer]", "allow_proposer_vote: false", "escalate_after: 2h", "---",
].join("\n");

function approvalStore(flag, overrides = {}) {
  const notes = {
    [APPROVAL_DEFAULT]: approvalMarkdown(1),
    [APPROVAL_OVERRIDE]: approvalMarkdown(2),
    ...overrides,
  };
  const reads = [];
  return {
    ...store(),
    env: { CONTEXT_AUTHORITY_PREVIEW: flag },
    treeEntries: async () => [...ENTRIES, ...Object.keys(notes).filter((key) => notes[key] !== null).map((key) => ({ key }))],
    get: async (key) => {
      // The workspace's own app switches, which say Areas is on.
      if (key === ENABLEMENT_KEY) return AREAS_ON;
      reads.push(key);
      assert.ok(notes[key], `unexpected read of ${key}`);
      return { text: async () => notes[key] };
    },
    reads,
  };
}

test("approval policy preview is off by default and shows only visible decision overrides when enabled", async () => {
  const { rules, overrides } = parsePrivacyManifest(MANIFEST.replace("  # none", "  policies.md: team\n  policies/finance/release.md: team"));
  const orient = (source, area = "areas/finance") => toolOrient(source, "team", rules, overrides, { area });
  for (const flag of [undefined, "true"]) {
    const source = approvalStore(flag);
    assert.doesNotMatch(text(await orient(source)), /Approval policy preview/i);
    assert.deepEqual(source.reads, []);
  }

  const source = approvalStore("on");
  const out = text(await orient(source));
  assert.match(out, /Approval policy preview/);
  assert.match(out, /release.*2 bot approvals.*maintainer/);
  assert.doesNotMatch(out, /release.*1 bot approval/);
  assert.doesNotMatch(text(await orient(source, "areas/engineering")), /Approval policy preview/);
});

test("approval policy preview neither reads hidden notes nor substitutes a default for a visible bad override", async () => {
  const { rules, overrides } = parsePrivacyManifest(MANIFEST.replace("  # none", "  policies.md: team"));
  const orient = (source, view = { rules, overrides }) => toolOrient(source, "team", view.rules, view.overrides, { area: "areas/finance" });
  const hidden = approvalStore("on");
  const absent = approvalStore("on", { [APPROVAL_OVERRIDE]: null });
  const out = text(await orient(hidden));
  assert.equal(out, text(await orient(absent)));
  assert.deepEqual(hidden.reads, [APPROVAL_DEFAULT]);
  assert.match(out, /release.*default candidate.*1 bot approval/);
  assert.doesNotMatch(out, /policies\/finance\/release\.md/);
  const entirelyHidden = approvalStore("on");
  assert.doesNotMatch(text(await orient(entirelyHidden, { rules: RULES, overrides: OVERRIDES })), /Approval policy preview/);
  assert.deepEqual(entirelyHidden.reads, []);

  const bothVisible = parsePrivacyManifest(MANIFEST.replace("  # none", "  policies.md: team\n  policies/finance/release.md: team"));
  const invalid = approvalStore("on", { [APPROVAL_OVERRIDE]: approvalMarkdown(2).replace("decision: release", "decision: spend") });
  const bad = text(await orient(invalid, bothVisible));
  assert.match(bad, /release.*unavailable/);
  assert.doesNotMatch(bad, /1 bot approval|default candidate|^- spend.*approval/m);
});

// @supa, 2026-12-24: the overview listed the areas folder whole, a thousand keys, for the areas' own notes.
// Sabotage: drop `isVisibleTextFile` from `seatEntries` → the secret area is named at team scope; ask for the
// abouts alone → the asked shape fails.
test("where the workspace's object lists, the seats ask it for the area notes and cards alone, and say the same", async () => {
  const asked = [];
  const narrowed = () => ({
    ...store(),
    treeEntries: async () => {
      throw new Error("the whole tree is not read");
    },
    treeChildren: async () => null,
    treeEntriesUnder: async () => {
      throw new Error("the folder is not listed whole");
    },
    // An object that narrows as asked; the secret area's note is handed too, as a tree that judged nothing would.
    treeManifest: async ({ folder, depth, only }) => {
      asked.push({ folder, ...(depth === undefined ? {} : { depth }), ...(only === undefined ? {} : { only }) });
      const under = ENTRIES.map(({ key }) => key).filter((key) => key.startsWith(`${folder}/`));
      const kept = under.filter((key) => (only === "abouts" && key.endsWith("/about.md")) || key.slice(folder.length + 1).split("/").length <= depth);
      return { served: true, entries: kept.map((path) => ({ path })), cursor: null };
    },
  });
  for (const scope of ["team", "private"]) {
    assert.equal(await areaSeatsSection(narrowed(), scope, RULES, OVERRIDES, AREA_ORG), await areaSeatsSection(store(), scope, RULES, OVERRIDES, AREA_ORG), scope);
  }
  assert.deepEqual(asked.slice(0, 2), [{ folder: "areas", depth: 2, only: "abouts" }, { folder: "areas", depth: 2, only: "abouts" }]);
  assert.doesNotMatch(await areaSeatsSection(narrowed(), "team", RULES, OVERRIDES, AREA_ORG), /areas\/secret/);
  const down = { ...narrowed(), treeManifest: async () => ({ served: false }) };
  assert.equal(await areaSeatsSection(down, "team", RULES, OVERRIDES, AREA_ORG), "");
});

/** The same workspace in its own object: it narrows a listing as asked, and names an area's projects from its table. */
function inObject({ table = true } = {}) {
  const asked = { folders: [], props: [] };
  const answers = {
    ...store(),
    treeEntries: async () => {
      throw new Error("the whole tree is not read");
    },
    treeEntriesUnder: async (folders) => {
      asked.folders.push(...folders);
      return ENTRIES.filter(({ key }) => folders.some((folder) => key.startsWith(`${folder}/`)));
    },
    treeChildren: async () => null,
    treeManifest: async ({ folder, depth = Infinity, only }) => {
      asked.folders.push(folder);
      const kept = ENTRIES.filter(({ key }) => key.startsWith(`${folder}/`) && ((only === "abouts" && key.endsWith("/about.md")) || key.slice(folder.length + 1).split("/").length <= depth));
      return { served: true, entries: kept.map(({ key, uploaded }) => ({ path: key, updatedAt: uploaded.getTime() })), cursor: null };
    },
    // Private projects too, as an object that judged nothing would answer: the gateway judges each again.
    objectFacts: async ({ ask, area }) => {
      if (ask !== "areaProjects" || !table) return null;
      // Wider than the area, as a list or a name with a comma comes: the gateway reads each project's own line.
      return { served: true, paths: Object.entries(PROPS).filter(([path, { properties }]) => path.startsWith("projects/") && String(properties.area ?? "").toLowerCase().includes(area.toLowerCase())).map(([path]) => path) };
    },
  };
  const treeFacts = answers.treeFacts;
  answers.treeFacts = async (request) => {
    if (request.ask === "props") asked.props.push(...request.paths);
    return await treeFacts(request);
  };
  return { answers, asked };
}

test("in the workspace's object, orient area says the same from the area's own folder and the projects table", async () => {
  for (const scope of ["team", "private"]) {
    for (const area of ["areas/finance", "areas/finance/payroll", "areas/engineering", "areas/secret", "areas/nothing"]) {
      const { answers, asked } = inObject();
      const said = text(await toolOrient(answers, scope, RULES, OVERRIDES, { area }));
      assert.equal(said, text(await toolOrient(store(), scope, RULES, OVERRIDES, { area })), `${scope} ${area}`);
      assert.ok(!asked.folders.some((folder) => folder.startsWith("projects")), "the projects folder is not listed");
      assert.ok(!asked.props.includes("projects/website/about.md") || area === "areas/engineering", "another area's project is not looked at");
      const old = inObject({ table: false });
      assert.equal(text(await toolOrient(old.answers, scope, RULES, OVERRIDES, { area })), said, `${scope} ${area}, no table`);
    }
    assert.equal(text(await toolOrient(inObject().answers, scope, RULES, OVERRIDES, { about: "roster" })), text(await toolOrient(store(), scope, RULES, OVERRIDES, { about: "roster" })), `${scope} roster`);
  }
});

/** Run `work` with these notes in the workspace too. */
async function withNotes(notes, work) {
  Object.assign(PROPS, notes);
  const added = Object.keys(notes).map((key) => ({ key, uploaded: at(1) }));
  ENTRIES.push(...added);
  try {
    await work();
  } finally {
    ENTRIES.splice(-added.length);
    for (const key of Object.keys(notes)) delete PROPS[key];
  }
}
const areaSaid = async (from, area = "areas/finance", rules = RULES) => text(await toolOrient(from, "team", rules, OVERRIDES, { area }));

test("a project's status is read by the list of the folder above it, whichever way the projects are found", async () => {
  const notes = { "projects/index.md": { properties: { "statuses-done": ["shelved"], "statuses-in-progress": ["cooking"] } }, "projects/stew/about.md": { properties: { area: "areas/finance", status: "cooking" } } };
  await withNotes(notes, async () => {
    const said = await areaSaid(inObject().answers);
    assert.equal(said, await areaSaid(store()));
    assert.match(said, /projects\/stew\/ — cooking/);
    assert.match(said, /2 in progress/);
  });
});

// Workhorse's review of context#2266: a list was joined in the table's row, and an owner above the areas folder was not listed.
test("a line written as a list says its first item, and an owner is inherited from above the areas folder", async () => {
  await withNotes({ "projects/two/about.md": { properties: { area: ["areas/finance", "areas/ops"], status: ["Done", "later"], owner: ["@nora", "@ben"] } } }, async () => {
    const said = await areaSaid(inObject().answers);
    assert.equal(said, await areaSaid(store()));
    assert.match(said, /projects\/two\/ — Done, @nora\n/);
  });
  const rules = [...RULES, { ...RULES.find(({ prefix }) => prefix === "areas"), prefix: "teams" }];
  await withNotes({ "teams/about.md": { properties: { owner: "@nora" } }, "teams/print/shop/about.md": { properties: {} }, "teams/print/shop/hours.md": { properties: {} } }, async () => {
    const { answers, asked } = inObject();
    const said = await areaSaid(answers, "teams/print/shop", rules);
    assert.equal(said, await areaSaid(store(), "teams/print/shop", rules));
    assert.match(said, /Owner: @nora \(held through teams\)/);
    assert.ok(asked.folders.includes("teams"));
  });
});

test("projects that can't be listed are an error, never none", async () => {
  const { answers } = inObject({ table: false });
  answers.treeEntriesUnder = async () => {
    throw new Error("busy");
  };
  assert.match(await areaSaid(answers), /cannot be read just now/);
});
