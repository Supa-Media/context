import {runSettings} from "@context/shared/src/botRunner.cjs";
import type {ManagedSetup,SetupAnswer} from "../console/botServer/useBotRunIO";
import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { FolderView } from "../console/files/FolderView";
import type { FolderPageHost } from "../console/files/folderPage/FolderPage";
import { baseName } from "../console/files/paths";
import type { NoteQueryInput } from "@context/sdk";
import type { ListNote } from "../console/files/listBlock/model";
import type { FileEntry, FolderListing } from "../console/files/types";
import { PageSlide } from "../design/components/PageSlide";
import { useColors } from "../design/theme";
import type { BotRunIO, NetworkSecret } from "../console/botServer/useBotRunIO";
import type { RunComputer } from "../../../../packages/bots/screens/page/botComputers";
import type { RunHealth, RunStatus } from "../../../../packages/bots/screens/page/runSetup";
import { refreshBot } from "../../../../packages/bots/screens/page/refreshBot";
import type { Bot } from "../../../../packages/bots/screens/page/bots";
import { BotLookupsScope, botLookups } from "../../../../packages/bots/screens/page/botHealth";
import { workItemsOf } from "../../../../packages/bots/screens/page/botWork";
import type { HookRow } from "../../../../packages/bots/screens/page/PanelBotHook";

type SeatIO = NonNullable<FolderPageHost["seat"]>;
type SeatState = NonNullable<Awaited<ReturnType<SeatIO["load"]>>>;

/**
 * `screen=bots-page`: the bots folder's page, beside the Areas folder, on cards shaped like a busy shared
 * workspace's: the reader's bots and a co-owner's, logos on some, and the "+ Add a bot" row under the list. Writes
 * land in memory only; nothing here reaches a gateway.
 */
/** Each bot's logo, as its card's stored picture would be read. */
export const LOGOS: Record<string, string> = {
  "finance": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAy0lEQVR4nO2XQQ7DIAwEIep/2p8kH2oOeVGf0if1ViEOWa8hiYl2bpHAGlYWOPn5nlMkpqsFaiSEkBBCQohwQo/2Et/tU36+1qWlWm65qSuVEreWU2hHpcSh5ekhow218k+4pqaF2EOz6wdPyNET7K7BEzoBCSE4Id+DQO0aPKHEh8SuHz+hxBza0XN3mYdKAk2MR3CLpj4U61+Hb/CosLSXKaEuNsY6WKiXjbFauB6SEAILNd68bDVTQr2cLHX0dCAkhJAQQkKIcEI/BBI3OwVSDNQAAAAASUVORK5CYII=",
  "grok-bot": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAxElEQVR4nO2XSw6AIAxE0XgNP/c/lfEk7gxh4XQKajHzdibQPCYN1GGe1xSJ8WuBEgkhJISQECKc0FRf4jj2/HNZtppqQ81NXajkuLWcQjcqOQ4tTw8ZbaiVF+GamhZiD82u7zwhR0+wuzpP6AUkhOCEfA8CtavzhBIfEru+/4QSc2hHz/1lHsoJNDE+wS+a+lGsfx2+waPA0l6mhJrYGOtgoVY2xmrhekhCCCxUefOy1UwJtXKy1NHTgZAQQkIICSHCCZ0mCTLNTnUPWgAAAABJRU5ErkJggg==",
  "socials": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAyklEQVR4nO2XMQ7DIBAEwUqZPMmF83AXzpPygXQRovDeHtg+rJ3OEpyG1QnOeVueKRLT1QI1EkJICCEhRDihR3uJef2Wn5/3q6VabrmpK5USt5ZTaEelxKHl6SGjDbXyT7impoXYQ7PrB0/I0RPsrsETOgEJITgh34NA7Ro8ocSHxK4fP6HEHNrRc3eZh0oCTYxHcIumPhTrX4dv8KiwtJcpoS42xjpYqJeNsVq4HpIQAgs13rxsNVNCvZwsdfR0ICSEkBBCQohwQj9U0zfHYsl8DAAAAABJRU5ErkJggg==",
};

/** Each bot: its folder, its name, whose it is, how it is reached, and whether its card names a logo. */
export type FixtureCard = [string, string, string, string, boolean];
const CARDS: FixtureCard[] = [
  ["architect", "Architect", "@ada", "webhook", false],
  ["capabilities", "Capabilities", "@ada", "mail", false],
  ["finance", "Finance", "@ada", "webhook", true],
  ["grok-bot", "Grok Bot", "@ada", "webhook", true],
  ["pipeline", "Pipeline", "@ada", "webhook", false],
  ["socials", "Socials", "@lin", "mail", true],
];

/**
 * How each bot runs, as its card says (`projects/bot-runner`): Architect and Pipeline on Cloudflare (Pipeline paused at
 * its limit), Finance self-hosted on a DeepSeek key, Socials (Lin's) on Cloudflare; the rest say nothing and read as
 * self-hosted. Drawn only with the runner on, which this page is unless `?runner=off`.
 */
const RUN: Record<string, Record<string, string>> = {
  architect: { runs_on: "cloudflare", harness: "claude-code", model: "claude-sonnet-5-5", billing: "subscription", plan: "max-20x", daily_limit: "10" },
  pipeline: { runs_on: "cloudflare", harness: "claude-code", model: "claude-opus-5-5", billing: "anthropic-key", daily_limit: "10" },
  finance: { runs_on: "self-hosted", harness: "claude-code", model: "deepseek-flash", billing: "deepseek-key", daily_limit: "5" },
  socials: { runs_on: "cloudflare", harness: "claude-code", model: "claude-haiku-5-5", billing: "anthropic-key", daily_limit: "5" },
};

const param = (name: string) => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(name));

/**
 * `?harness=<state>` (SUPA-361, synthetic fixture evidence only): the shared-login Harness states of Bot, Setup,
 * Harness. Made-up logins and models; nothing reaches a vault, runner, provider or real account. States:
 * `shared` (default, shared-only Claude, no fallbacks line), `fallbacks` (card with `fallbacks: [codex, google]`),
 * `legacy` (Codex main with legacy `fallback: claude`, shared only), `own` (the bot's own sign-in, no fallbacks line),
 * `no-login` (no shared ChatGPT login), `api-key` (an API-key card keeps the legacy Harness), `limit` (every shared
 * ChatGPT login at its limit), `test-failed`, `testing`/`saving` (the screen stays in that loading state),
 * `refuse-expired`, `refuse-changed`, `refuse-login` (each refused save's own words), and `checking` (status still
 * pending). `?bot=<slug>` opens that bot's page directly (Bots → bot → Setup → Harness, not the phone's bot chat).
 */
const HARNESS_STATE = (): string => param("harness") ?? "shared";
const scenarioRun = (slug: string): Record<string, unknown> => {
  const base = RUN[slug] ?? {};
  if (slug !== "architect") return base;
  switch (HARNESS_STATE()) {
    case "api-key":
      return { ...base, billing: "anthropic-key" };
    case "fallbacks":
      return { ...base, fallbacks: ["codex", "google"] };
    case "legacy":
      return { ...base, harness: "codex", model: "gpt-5.4", fallback: "claude", billing: "subscription" };
    default:
      return base;
  }
};

/**
 * `?computer=waiting|running|idle`: Capabilities runs on a computer its people lend (`runs_on: computer`;
 * docs/decisions/app-and-console/computers.md), waiting for one, running on the Studio Mac, or idle. Its Computer row
 * lists these: Ada's own Mac lent to her bots, a server lent to every bot and offline, and Lin's laptop lent to none.
 * `&logins=ask|changed|approved`: its environment's logins reach that computer, and Ada's approval is asked for, asked for
 * again, or given (docs/decisions/app-and-console/computer-logins.md); `none|many` asks with no saved login, or eight;
 * `lins` asks for a bot on Lin's environment, `bare` for one with none; `checking|unread` never answers, or can't be read; `moved` refuses the first Approve.
 * `server` asks for a server somebody else runs, kept for every bot (server-boxes.md).
 * `all` asks once for all of Ada's bots, on her own server, and `others` again for a card somebody else changed since.
 * `&computers=none`: the workspace has no computers at all, so the list is "Any with room" and one line saying so.
 */
const COMPUTERS: RunComputer[] = [
  { id: "m-studio", name: "Studio Mac", state: "online", bots: "mine", canBots: true },
  { id: "m-server", name: "Build server", state: "offline", bots: "workspace", canBots: true, mine: false },
  { id: "m-laptop", name: "Lin's laptop", state: "online", bots: "none", canBots: true, mine: false },
];
const computerRun = (): Record<string, Record<string, string>> =>
  param("computer") === null ? {} : { capabilities: { runs_on: "computer", computer: param("computer") === "running" ? "m-studio" : "any", harness: "claude-code", model: "claude-sonnet-5-5", billing: "subscription", plan: "max-20x", daily_limit: "10", ...(param("logins") === null || param("logins") === "bare" ? {} : { environment: param("logins") === "lins" ? "lin/web-app" : "web-app" }) } };

/** Ada's approval of Capabilities' logins, kept in memory. */
function fakeLogins(): Pick<BotRunIO, "logins" | "loginsApprove" | "loginsWithdraw"> {
  const which = param("logins");
  const HOSTS = ["github.com", "api.github.com", "api.anthropic.com", "registry.npmjs.org"];
  const REPOS = ["example-org/web", "example-org/shared", "example-org/customer-billing-and-invoices", "example-org/warehouse-inventory-synchronisation", "example-org/mobile-app-release-automation", "example-organisation-research/monthly-reporting-pipeline", "example-org/design-system", "example-org/internal-developer-documentation"];
  const many = [...HOSTS, "api.openai.com", "api.cloudflare.com", "sentry.example", "docs.example", "calendar.example", "warehouse.internal.example"];
  const at = new Date(2026, 11, 25, 14, 15).getTime();
  const every = which === "all" || which === "others";
  let given: number | null = which === "approved" || which === "changed" || which === "others" ? at : null;
  let approved = which === "approved";
  let changed: "card" | "others" | null = which === "changed" ? "card" : which === "others" ? "others" : null;
  let moved = which !== "moved";
  const set = (to: boolean) => async () => {
    if (to && !moved) {
      moved = true;
      return { error: "Its card or environment changed since you opened this. Read it again, then approve." };
    }
    [approved, changed, given] = [to, null, to ? at : null];
    return { ok: true as const };
  };
  return {
    logins: async () => {
      if (which === "checking") return new Promise(() => undefined);
      if (which === "unread") return { error: "Check your connection, then try again." };
      return { version: "a".repeat(64), approved, changed, theirServer: which === "server", ...(every ? { all: true, byAll: given !== null, backAll: given !== null } : {}), approvedAt: given, environment: which === "bare" ? null : which === "lins" ? "lin/web-app" : "web-app", ...(which === "lins" ? { environmentOwner: "@lin" } : {}), hosts: which === "none" || which === "bare" ? [] : which === "many" ? many : HOSTS, repos: which === "bare" ? [] : which === "many" ? REPOS : REPOS.slice(0, 2) };
    },
    loginsApprove: set(true),
    loginsWithdraw: set(false),
  };
}

/** `?slow=1`: what a bot is working on and its projects never answer, so its panel waits for both. */
const SLOW = param("slow") === "1";
/**
 * `?tex=on`: Finance is on Tex's system (SUPA-367), on Ada's Claude plan and her Mac, with a work list;
 * `?tex=offline` closes the Mac, `?tex=empty` has nothing in progress. Invented, like the rest.
 */
const TEX = param("tex") === "first" || param("tex") === "only" ? null : param("tex");
const TEX_CARD = { system: "tex", harness: "claude-code", runs_on: "computer", computer: "mac-1", billing: "subscription", model: "claude-sonnet-5-6" };
function texWork(): unknown[] {
  if (TEX === "empty") return [];
  const at = (minutes: number) => Date.now() - minutes * 60_000;
  return [
    { id: "t-3", name: "Close November's books", state: "working", startedAt: at(50), lastProgressAt: at(1), steps: [{ text: "Matched 212 bank lines to the ledger", state: "done" }, { text: "Posted the November payroll entry", state: "done" }, { text: "Checking 3 card charges with no receipt", state: "doing" }] },
    { id: "t-4", name: "Pick the tax category for the design app charge", state: "waiting", startedAt: at(30), lastProgressAt: at(18), say: "Which category is the $45 design app charge?", options: ["Software", "Design tools"], steps: [] },
    { id: "t-2", name: "Draft the Q4 summary", state: "review", startedAt: at(90), lastProgressAt: at(35), endedAt: at(35), pr: "example-org/web#12", say: "Two pages, saved in Finance's notes as Q4 summary.", steps: [{ text: "Gathered the Q4 numbers", state: "done" }, { text: "Wrote the draft", state: "done" }] },
    { id: "t-1", name: "Import the old receipts", state: "failed", reason: "exit", startedAt: at(200), lastProgressAt: at(180), endedAt: at(180), steps: [{ text: "Read the first folder", state: "done" }, { text: "Read the second folder", state: "todo" }] },
  ];
}
function fakeWork(): Pick<BotRunIO, "computers" | "work" | "workAct"> {
  let threads = texWork() as Record<string, unknown>[];
  const change = (id: string, patch: Record<string, unknown>) => {
    threads = threads.map((each) => (each.id === id ? { ...each, ...patch } : each));
  };
  return {
    computers: async () => [{ id: "mac-1", name: "Ada's Mac", state: TEX === "offline" ? "offline" : "online", bots: "mine", canBots: true, mine: true }],
    work: async (bot) => SLOW ? new Promise<never>(() => {}) : (bot === "finance" ? { items: workItemsOf({ threads })! } : null),
    workAct: async (_bot, id, act) => {
      const now = Date.now();
      if (act.do === "stop") change(id, { state: "failed", reason: "killed-stopped", endedAt: now });
      else if (act.do === "approve") change(id, { state: "done", endedAt: now });
      else change(id, { state: "working", startedAt: now, lastProgressAt: now, endedAt: null, say: null, options: [], pr: null });
      return { ok: true };
    },
  };
}

/** Each bot's own app, where it isn't Grok: Capabilities checks in from Muse, Finance is a Poke bot. */
const KIND: Record<string, string> = { capabilities: "muse", finance: "poke" };

const HOUR = 3_600_000;
/** `?tex=first`: one kind of bot, with bots in every place one can run; `?tex=only`: nobody's bots yet. */
const TEX_FIRST = param("tex") === "first" || param("tex") === "only";
const PLACES: Record<string, Record<string, string>> = {
  architect: { system: "tex", harness: "claude-code", runs_on: "computer", computer: "ada-mac" },
  pipeline: { system: "tex", harness: "pi", runs_on: "" },
  ...(param("theirs") === null ? {} : { socials: { system: "tex", harness: "pi", runs_on: "" } }),
};

/**
 * `?chats=seed`: Ada's chats with two bots (SUPA-267), so the chat list shows its last line, time and order, and
 * Architect's helpers' notes, so a helper's thread opens beside the list. Invented.
 */
function chatSeed(): Record<string, string> {
  if (param("chats") !== "seed") return {};
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const note = (name: string, lines: string[]) => ["# Mail with " + name, "", "```mail", ...lines, "```", ""].join("\n");
  return {
    "bots/architect/mail/ada.md": note("Architect", [
      `- ${ago(12)} @ada to architect [ask]: Is the schema change safe to ship?`,
      `- ${ago(9)} architect (Claude) to everyone [re ${ago(12)}]: Yes. It only adds a column, and the backfill runs after.`,
    ]),
    "bots/finance/mail/ada.md": note("Finance", [`- ${ago(60 * 26)} @ada to finance [ask]: Send me last month's spend when you can.`]),
    // Architect's helpers' own notes, so a helper's thread opens on its progress and its mail (Dev, 2026-12-21).
    "bots/architect/helpers/check-build.md": [
      "# Check the latest build", "", "## Progress", "", "- [x] Pull the newest main", "- [x] Run the web tests", "- [ ] Run the mobile tests", "",
      "```mail", `- ${ago(6)} claude-via-architec-a3f1 (Claude) to architect: Web tests are green. Running the mobile tests now.`,
      `- ${ago(2)} @ada to claude-via-architec-a3f1 [ask]: Thanks. Skip the tablet runs for now.`, "```", "",
    ].join("\n"),
    "bots/architect/helpers/flaky-test.md": [
      "# Find the flaky search test", "", "## Progress", "", "- [x] Rerun it ten times", "- [ ] Ask which fixture it should use", "",
      "```mail", `- ${ago(14)} claude-via-architec-b7c2 (Claude) to architect [ask]: It fails 3 times in 10 with the shared fixture. Should it get its own?`, "```", "",
    ].join("\n"),
    "bots/architect/helpers/review.md": [
      "# Review the release notes", "", "## Progress", "", "- [x] Read the merged PRs", "- [x] Check each bullet", "",
      "```mail", `- ${ago(65)} claude-via-architec-c9d3 (Claude) to architect: Done. Two bullets were not live yet, so I dropped them.`, "```", "",
    ].join("\n"),
  };
}
/** The runner's own check for a bot that needs its person, by cause (`infra/bot-runner/src/health.js`). */
const HEALTH: Record<string, RunHealth> = {
  "no-sign-in": { ok: false, why: "no sign-in", words: "It can't run: it has no model sign-in for its billing, so connect one under Billing in its panel." },
  "no-access": { ok: false, why: "no access", words: "It can't run: Context couldn't sign it in, so check that its person can still edit this workspace." },
  failing: { ok: false, why: "failing", words: "Its last 3 runs failed, the last with: npm install exited 1." },
  stuck: { ok: false, why: "stuck", words: "Its mail has waited 40 minutes and no run has started." },
};
const run = (state: "idle" | "running" | "paused", spentUsd: number, tokensIn: number, tokensOut: number, ends: string | null, health: RunHealth = { ok: true }, keptAt: number | null = null): RunStatus => ({
  on: true,
  manual: true,
  run: { state, spentUsd, raisedUsd: 0, tokensIn, tokensOut, runsToday: 6, lastRunAt: null, lastError: null, health, workspace: keptAt === null ? { kept: false, at: null } : { kept: true, at: keptAt } },
  key: { saved: ends !== null, billing: null, ends },
});
/** `?theirs=paused|needs|unread`: the day of Socials, Lin's bot, as a teammate's gateway answers it: nothing of its sign-ins. */
function theirsNow(): RunStatus {
  const which = param("theirs");
  const { manual: _, ...rest } = run(which === "paused" ? "paused" : "idle", which === "paused" ? 5.1 : 0.4, 300_000, 40_000, null, which === "needs" ? HEALTH["no-sign-in"] : { ok: true }) as Extract<RunStatus, { on: true }>;
  return which === "unread" ? { ...rest, run: { ...rest.run, state: "off", unread: true } } : rest;
}
/** The gateway offers no Wake now for a bot on a computer. */
const noWake = (status: RunStatus): RunStatus => {
  const { manual: _, ...rest } = status as RunStatus & { manual?: true };
  return rest as RunStatus;
};
/** `?health=<cause>` gives Architect that cause; `?needs=off` clears Pipeline's stuck mail. */
const STATUS = (): Record<string, RunStatus> => ({
  // `?chats=seed`: Architect has a live run, so the chat list shows its Working word (chat-ui-spec section 8, item 1).
  architect: run(param("chats") === "seed" ? "running" : "idle", 4.2, 1_200_000, 80_000, "x7Qa", HEALTH[param("health") ?? ""] ?? { ok: true }, Date.now() - 2 * HOUR),
  pipeline: run("idle", 3.1, 2_100_000, 150_000, "k2Lm", param("needs") === "off" ? { ok: true } : HEALTH.stuck),
  finance: run("running", 0.85, 250_000, 15_000, "d9Zt"),
  socials: theirsNow(),
  ...(param("computer") === "idle" ? { capabilities: { ...noWake(run("idle", 0, 0, 0, null)), place: { computer: null, waiting: null, chosen: param("computers") === "studio" ? { id: "m-studio", name: "Studio Mac" } : { id: "any", name: null } } } as RunStatus } : {}),
  ...(param("computer") === "waiting" ? { capabilities: { ...noWake(run("idle", 0, 0, 0, null)), place: { computer: null, waiting: { since: Date.now() - 12 * 60_000, ...(param("logins") === null ? {} : { reason: "loginApproval" }) } } } as RunStatus } : {}),
  ...(param("computer") === "running" ? { capabilities: { ...noWake(run("running", 0, 0, 0, null)), place: { computer: { id: "m-studio", name: "Studio Mac" }, waiting: null } } as RunStatus } : {}),
});

/** The reader's environments, beside the bot cards (`?envs=none` for none): Web app with one sealed secret. */
const ENV_TEXT: Record<string, string> = {
  "bots/environments/web-app.md": '---\nnetwork: allowlist\nhosts: ["registry.npmjs.org", "api.example.com"]\nrepos: ["example-org/web", "example-org/shared"]\n---\n\n## Setup\n\n```bash\npnpm install\npnpm build\n```\n\n## Variables\n\n```\nNODE_ENV=production\nLOG_LEVEL=info\n```\n',
  "bots/environments/research.md": "---\nnetwork: full\n---\n",
};
const ENV_NOTES = (): ListNote[] =>
  param("envs") === "none"
    ? []
    : [
        { path: "bots/environments/web-app.md", properties: { network: "allowlist", hosts: ["registry.npmjs.org", "api.example.com"], repos: ["example-org/web", "example-org/shared"] } },
        { path: "bots/environments/research.md", properties: { network: "full" } },
      ];

/**
 * Ada sent Architect a Refresh as the fixture opened, so its panel says when it last went. Sent into nothing: no mail
 * note is added, which would put Ada's own line in the bot's Activity.
 */
if (typeof window !== "undefined") {
  const architect = { name: "Architect", slug: "architect", mailFolder: "bots/architect/mail", card: { path: "bots/architect/about.md" } } as unknown as Bot;
  void refreshBot(architect, { me: "@ada", exists: false, create: async () => undefined });
}

const PROVIDER_OF_HARNESS: Record<string, "claude" | "codex" | "google"> = { "claude-code": "claude", codex: "codex", antigravity: "google" };
const HARNESS_OF_PROVIDER: Record<string, string> = { claude: "claude-code", codex: "codex", google: "antigravity" };
const PROVIDER_NAME: Record<string, string> = { claude: "Claude Code", codex: "Codex", google: "Google" };
const fixtureUuid = () => (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : "00000000-0000-4000-8000-000000000000");
const CLAUDE_MODELS = ["claude-opus-5-6", "claude-sonnet-5-6", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];

/** Shared counts and own sign-ins for the chosen `?harness=` state, in the gateway's `bot_run` status shape. */
function fixtureLogins(state: string): { shared: Record<string, { count: number; healthy: number; nextAt: number | null; models?: string[] }>; own: { claude: boolean; codex: boolean; google: boolean } } {
  const google = { count: 1, healthy: 1, nextAt: null, models: ["gemini-4-neon-medium"] };
  const claude2 = { count: 2, healthy: 2, nextAt: null, models: CLAUDE_MODELS };
  if (state === "own") return { shared: { claude: claude2, codex: { count: 2, healthy: 2, nextAt: null }, google }, own: { claude: true, codex: true, google: false } };
  if (state === "no-login") return { shared: { claude: { count: 1, healthy: 1, nextAt: null, models: CLAUDE_MODELS }, codex: { count: 0, healthy: 0, nextAt: null }, google }, own: { claude: false, codex: false, google: false } };
  if (state === "limit") return { shared: { claude: { count: 1, healthy: 1, nextAt: null, models: CLAUDE_MODELS }, codex: { count: 1, healthy: 0, nextAt: Date.now() + 3 * 60 * 60_000 }, google }, own: { claude: false, codex: false, google: false } };
  return { shared: { claude: claude2, codex: { count: 2, healthy: 2, nextAt: null }, google }, own: { claude: false, codex: false, google: false } };
}

function fixtureBackups(harness: string, props: Record<string, unknown>): string[] {
  const raw = props.fallbacks;
  if (Array.isArray(raw)) return raw.map((word) => HARNESS_OF_PROVIDER[String(word)] ? String(word) : ({ google: "google", antigravity: "google", codex: "codex", claude: "claude", "claude-code": "claude", "claude-haiku": "claude" } as Record<string, string>)[String(word)] ?? "").filter(Boolean);
  if (typeof raw === "string" && raw.trim() !== "") return raw.replace(/^\s*\[|\]\s*$/g, "").split(",").map((word) => ({ google: "google", antigravity: "google", codex: "codex", claude: "claude", "claude-code": "claude", "claude-haiku": "claude" } as Record<string, string>)[word.trim()] ?? "").filter(Boolean);
  if (harness === "codex" && /claude/i.test(String(props.fallback ?? ""))) return ["claude"];
  if (harness === "antigravity" && String(props.fallback ?? "") !== "none") return ["codex"];
  return [];
}

/** The runner's answers for Harness, in memory: the same shapes the gateway at this head answers with. Synthetic only. */
function setupFixture(): ManagedSetup {
  const state = HARNESS_STATE();
  const props: Record<string, unknown> = { ...RUN.architect, ...scenarioRun("architect") };
  let current = runSettings(props as Record<string, string>);
  let revision = "fixture-r1";
  let lastProbe: { testId: string; harness: string; model: string; sharedOnly: boolean; moves: boolean; backups: string[] } | null = null;
  const logins = fixtureLogins(state);
  const models = ["gpt-5.4", "gpt-5.4-mini"];
  const googleModels = logins.shared.google.models ?? ["gemini-4-neon-medium"];
  const previousOf = () => (current.harness !== "claude-code" ? String(props.claude_model ?? "claude-haiku-5-5") : current.model);
  const isShared = state !== "api-key" && current.billing === "subscription";
  const preview = (harness: string, model: string) => {
    const target = PROVIDER_OF_HARNESS[harness] ?? "codex";
    const oldMain = PROVIDER_OF_HARNESS[current.harness] ?? "claude";
    const sharedOnly = !logins.own.claude && !logins.own.codex && !logins.own.google;
    const hasLine = props.fallbacks !== undefined && props.fallbacks !== null && !(typeof props.fallbacks === "string" && props.fallbacks.trim() === "");
    const moves = hasLine || sharedOnly;
    const existing = fixtureBackups(current.harness, props);
    let backups: string[];
    if (oldMain === target) backups = existing.filter((each) => each !== target);
    else if (moves) backups = [oldMain, ...existing].filter((each, at, list) => each !== target && list.indexOf(each) === at);
    else backups = existing.filter((each) => each !== target);
    const tries = [target, ...backups].map((id, at) => ({ id, name: PROVIDER_NAME[id] ?? id, harness: HARNESS_OF_PROVIDER[id] ?? harness, ...(at === 0 ? { model } : {}) }));
    return { target, oldMain, sharedOnly, hasLine, moves, backups, tries };
  };
  return async (a) => {
    if (state === "checking" && a.op === "status") return new Promise<SetupAnswer>(() => {});
    if (a.op === "status") {
      if (!isShared) return { revision, current, active: null, connected: false, previous: previousOf(), state: "disconnected", lastError: null } as unknown as SetupAnswer;
      return {
        revision, current, active: null, connected: logins.own.codex === true, previous: previousOf(), state: logins.own.codex ? "connected" : "disconnected", lastError: null,
        shared: logins.shared, own: logins.own, environment: "web-app", canChange: true, claudeTarget: previousOf(),
      } as unknown as SetupAnswer;
    }
    if (a.op === "models") {
      if (state === "limit") return { error: "The shared ChatGPT logins have hit their limits.", retryAt: logins.shared.codex.nextAt ?? Date.now() + 3 * 60 * 60_000 };
      if (a.harness === "antigravity") return { state: "connected", revision, model: a.model, models: googleModels.map((id) => ({ id })), billing: "subscription" } as unknown as SetupAnswer;
      if (a.harness === "claude-code") return { models: CLAUDE_MODELS } as unknown as SetupAnswer;
      return { models } as unknown as SetupAnswer;
    }
    if (a.op === "test") {
      if (state === "testing") return new Promise<SetupAnswer>(() => {});
      if (state === "test-failed") return { error: "The test failed. Check access and usage limits. Your bot is unchanged." };
      const harness = a.harness ?? "codex";
      const model = a.model ?? "";
      const plan = preview(harness, model);
      const testId = harness === "antigravity" ? `agy-${fixtureUuid()}` : fixtureUuid();
      lastProbe = { testId, harness, model, sharedOnly: plan.sharedOnly, moves: plan.moves, backups: plan.backups };
      return {
        testId, revision, harness, model, tries: plan.tries,
        cardHadFallbacks: plan.hasLine, sharedOnly: plan.sharedOnly,
        oldMain: plan.oldMain, newMain: plan.target,
      } as unknown as SetupAnswer;
    }
    if (a.op === "switch") {
      if (state === "saving") return new Promise<SetupAnswer>(() => {});
      if (state === "refuse-expired") return { error: "This test is no longer valid. Test again. Your bot is unchanged." };
      if (state === "refuse-changed") { revision = "fixture-r2"; return { error: "This bot’s setup changed. Check the current provider, then test again." }; }
      if (state === "refuse-login") return { error: "The login you tested was removed or reconnected. Test again." };
      if (lastProbe === null || lastProbe.testId !== a.testId) return { error: "This test is no longer valid. Test again. Your bot is unchanged." };
      const target = lastProbe.harness;
      const nextProps: Record<string, unknown> = { ...props, harness: target, model: lastProbe.model, billing: "subscription" };
      if (target === "antigravity") {
        if (current.harness === "claude-code") { nextProps.claude_model = current.model; nextProps.claude_billing = current.billing; }
        if (current.harness === "codex") nextProps.codex_model = current.model;
        nextProps.antigravity_account = null;
      }
      if (target === "codex" && current.harness === "claude-code") { nextProps.claude_model = current.model; nextProps.claude_billing = current.billing; }
      const plan = preview(target, lastProbe.model);
      if (plan.oldMain !== plan.target && plan.moves) nextProps.fallbacks = plan.backups;
      Object.assign(props, nextProps);
      current = runSettings(props as Record<string, string>);
      revision = `fixture-r${Number(revision.split("r")[1] ?? 1) + 1}`;
      return { ok: true, current } as unknown as SetupAnswer;
    }
    return { error: `unexpected ${a.op}` };
  };
}
function fakeRunIO(mail: Map<string, string>): BotRunIO {
  const now = new Map(Object.entries(STATUS()));
  const secrets = new Map<string, NetworkSecret[]>([["web-app", [{ environment: "web-app", host: "api.example.com", header: "Authorization", scheme: "Bearer" }]]]);
  return {
    ...(param("screen")==="managed-setup"||param("screen")==="bot-harness"?{managed:setupFixture()}:{}),
    ...(TEX === null ? {} : fakeWork()),
    ...(param("logins") === null ? {} : fakeLogins()),
    mail: {
      read: async (path) => ({ text: mail.get(path) ?? "# Mail\n", etag: "fixture" }),
      write: async (path, text) => { mail.set(path, text); },
    },
    ...(TEX === null ? { computers: async () => (param("computers") === "none" ? [] : COMPUTERS) } : {}),
    wake: async () => param("unavailable") ? { error: "The runner is unavailable. Try again." } : { ok: true },
    urgent: async (bot) => ({ sender: "@ada", at: new Date().toISOString(), path: `bots/${bot}/mail/ada.md` }),
    chat: async (bot) => ({ sender: "@ada", at: new Date().toISOString(), path: `bots/${bot}/mail/ada.md` }),
    status: async (bot) => now.get(bot) ?? run("idle", 0, 0, 0, null),
    raise: async (bot) => {
      const was = now.get(bot);
      const raisedUsd = (was?.on === true ? was.run.raisedUsd : 0) + 5;
      if (was?.on === true) now.set(bot, { ...was, run: { ...was.run, raisedUsd, state: "idle" } });
      return { raisedUsd };
    },
    key: async (_bot, _billing, secret) => ({ ends: secret.slice(-4) }),
    loginStart: async () => ({ loginId: "login-fixture", url: "about:blank" }),
    loginFinish: async (_bot, _loginId, code) => (code.trim() === "" ? { error: "Paste the code Claude shows first." } : { ends: "c1aU" }),
    reset: async () => ({ dropped: true }),
    secrets: async (_bot, environment) => ({ secrets: secrets.get(environment) ?? [] }),
    saveSecret: async (_bot, secret) => {
      secrets.set(secret.environment, [...(secrets.get(secret.environment) ?? []), { environment: secret.environment, host: secret.host, header: secret.header ?? "Authorization", scheme: "" }]);
      return { host: secret.host };
    },
    removeSecret: async (_bot, environment, host) => {
      secrets.set(environment, (secrets.get(environment) ?? []).filter((each) => each.host !== host));
      return { removed: true };
    },
  };
}

const NOTES = (cards: readonly FixtureCard[] = CARDS): ListNote[] => [
  { path: "areas/about.md", properties: { agents: cards.map(([, name]) => name) } },
  ...cards.map(([slug, name, whose, reach, logo]) => ({
    path: `bots/${slug}/about.md`,
    properties: { holder: name, kind: "agent", bot: KIND[slug] ?? "grok", belongs_to: whose, reach, ...(!logo ? {} : { avatar: `upload-${slug}.png` }), ...scenarioRun(slug), ...(computerRun()[slug] ?? {}), ...(TEX !== null && slug === "finance" ? TEX_CARD : {}), ...(TEX_FIRST ? (PLACES[slug] ?? {}) : {}), ...(param("envs") !== "none" && (slug === "pipeline" || (slug === "architect" && param("health") !== "stuck")) ? { environment: "web-app" } : {}) },
  })),
  ...ENV_NOTES(),
  ...(TEX === null ? [] : ["agent.md", "memory.md"].map((leaf) => ({ path: `bots/finance/${leaf}`, properties: {} }))),
  ...Object.keys(chatSeed()).map((path) => ({ path, properties: {} })),
  // `?helpers=ended`: none working now, the Helpers line's quiet state.
  { path: "bots/architect/helpers/check-build.md", properties: { kind: "helper", task: "Check the latest build", mail: "claude-via-architec-a3f1", status: param("helpers") === "ended" ? "done" : "working", progress: "Running the mobile tests", started: new Date(Date.now() - 180000).toISOString(), ...(param("helpers") === "ended" ? { ended: new Date(Date.now() - 60000).toISOString() } : {}) } },
  { path: "bots/architect/helpers/flaky-test.md", properties: { kind: "helper", task: "Find the flaky search test", mail: "claude-via-architec-b7c2", status: param("helpers") === "ended" ? "stopped" : "waiting", progress: "Asked which fixture to use", started: new Date(Date.now() - 20 * 60000).toISOString(), ...(param("helpers") === "ended" ? { ended: new Date(Date.now() - 5 * 60000).toISOString() } : {}) } },
  { path: "bots/architect/helpers/review.md", properties: { kind: "helper", task: "Review the release notes", mail: "claude-via-architec-c9d3", status: "done", ended: new Date(Date.now() - HOUR).toISOString() } },
  { path: "bots/architect/mail/lin.md", properties: {} },
  { path: "bots/architect/mail/pipeline.md", properties: {} },
  { path: "bots/architect/mail/finance.md", properties: {} },
  { path: "bots/architect/sessions/2026-12-13T12-00-00Z.md", properties: { kind: "bot-session" } },
  { path: "areas/finance/about.md", properties: { owner: "Finance", works: "true" } },
  { path: "areas/scorecard/about.md", properties: { owner: "Grok Bot" } },
  { path: "areas/devops/about.md", properties: { owner: "Pipeline" } },
  { path: "areas/growth/about.md", properties: { owner: "@lin", delegate: "Socials" } },
];

const entry = (kind: "file" | "folder", path: string, name: string): FileEntry => ({ kind, path, name, visibility: "team", inherited: "team", exception: false, readOnly: false });
const directory = param("directory");
const LISTING: FolderListing = { path: "bots", folderDefault: "team", entries: CARDS.map(([slug]) => entry("folder", `bots/${slug}`, slug)), truncated: false, manifestUsable: true };

/** The reader's own bots, as `/files/seat` lists them (`live/seatRoute.js`); `?seat=off` draws the page with the seat off. */
const MINE = CARDS.filter(([, , whose]) => whose === "@ada").map(([slug, name]) => ({ name, mail: slug }));

/**
 * The bots page's host, in memory: its notes, run status, seat and lookups. The office's side-panel fixture uses it
 * too, with its own bots' cards, so a bot pressed there opens the Bots page's real panel.
 */
export function useBotsFixtureHost(cards: readonly FixtureCard[] = CARDS) {
  const [notes, setNotes] = useState(() => {
    if (!directory) return NOTES(cards);
    const bots: FixtureCard[] = [
      ["scout", "Scout", "@ada", "mail", false],
      ["muse", "Muse", "@lin", "mail", false], ["arlo", "Arlo", "@lin", "mail", false],
      ["bug-basher", "Bug Basher", "@ada", "mail", false], ["forge", "Forge", "@ada", "mail", false],
      ["torvalds", "Torvalds", "@ada", "mail", false], ["urkel", "Urkel", "@ada", "mail", false],
      ["workhorse", "Workhorse", "@ada", "mail", false],
    ];
    return NOTES(bots).filter(note => note.path === "areas/about.md" || note.path.endsWith("/about.md") && !!note.properties.bot).map(note => {
      if (!note.properties.bot || note.path === "bots/scout/about.md") return note;
      const owner = String(note.properties.belongs_to).slice(1);
      return { ...note, path: note.path.replace("bots/", "bots/" + owner + "/"), properties: { ...note.properties, runs_on: "cloudflare" } };
    }).filter(note => !["first", "empty"].includes(directory) || !note.path.startsWith("bots/ada/"));
  });
  // What "+ New environment" and Refresh write, in memory; read back like the fixture's own notes.
  const [bodies, setBodies] = useState<Record<string, string>>(() => ({ ...ENV_TEXT, ...chatSeed() }));
  const seatOn = typeof window === "undefined" || new URLSearchParams(window.location.search).get("seat") !== "off";
  // The bot runner's flag, on here unless `?runner=off` (`projects/bot-runner`).
  const runnerOn = typeof window === "undefined" || new URLSearchParams(window.location.search).get("runner") !== "off";
  const [mail] = useState(() => new Map<string, string>(Object.entries(chatSeed())));
  const [pictures] = useState(() => new Map<string, string>());
  const botRun = useMemo(() => (runnerOn ? fakeRunIO(mail) : undefined), [mail, runnerOn]);
  const [seat, setSeat] = useState<SeatState>(seatOn ? { on: true, seat: "Grok Bot", dead_letter: "", bots: MINE } : { on: false });
  const seatIO = useMemo<SeatIO>(
    () => ({
      load: async () => seat,
      set: async (field, bot) => {
        const next = { ...seat, [field]: bot ?? "" };
        setSeat(next);
        return next;
      },
    }),
    // Read once: the bar keeps its own copy after a set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const host = useMemo<FolderPageHost>(() => {
    const write = (path: string, changes: readonly (readonly [string, unknown])[]) =>
      setNotes((was) => {
        const found = was.find((note) => note.path === path);
        const properties = { ...(found?.properties ?? {}) } as Record<string, unknown>;
        for (const [key, value] of changes) if (value === null) delete properties[key];
        else properties[key] = value;
        return [...was.filter((note) => note.path !== path), { path, properties } as ListNote];
      });
    const create = async (path: string, text: string) => {
      if (path.includes("/mail/")) {
        mail.set(path, text);
        return;
      }
      setBodies((was) => ({ ...was, [path]: text }));
      setNotes((was) => (was.some((note) => note.path === path) ? was : [...was, { path, properties: {} } as ListNote]));
    };
    return {
      // No workspace: the panels read and write through what this fixture hands them, never a gateway it has not got.
      workspaceId: "",
      botsByOwner: !!directory,
      botOwnerHandle: "ada",
      tasks: { io: { create, makeFolder: async () => {} }, say: () => {}, refresh: () => {} },
      seat: seatIO,
      ...(botRun === undefined ? {} : { botRun }),
      ...(TEX_FIRST ? { botsOnTex: { tex: true } } : {}),
      people: ["Ada", "Lin"],
      me: ["@ada"],
      source: {
        queryNotes: async ({ folder }: NoteQueryInput) => {
          if (directory === "waiting" || SLOW) return new Promise(() => {});
          if (directory === "error") throw new Error("Offline");
          const rows = notes.filter(note => note.path.startsWith(folder + "/") && /^[^/]+\/about\.md$/.test(note.path.slice(folder.length + 1)));
          return { kind: "noteQuery", rows: rows.map(row => ({ ...row, noteId: row.path })), nextCursor: null };
        },
        load: async () => ({ notes, complete: true }),
        readBody: async (path: string) => (bodies[path] === undefined ? null : { text: bodies[path], encrypted: false }),
        searchOwners: async () => ({ people: [{ value: "@ada", name: "Ada", isMe: true }, { value: "@lin", name: "Lin", isMe: false }], agents: [], truncated: false }),
        // A picture sent in a bot's chat is kept here, by its leaf, and read back the same way.
        readPicture: async (card: string, leaf?: string) => (leaf !== undefined ? pictures.get(leaf) : undefined) ?? LOGOS[card.split("/")[1] ?? ""] ?? null,
        storePicture: async (picture: { bytes: ArrayBuffer; contentType: string }) => {
          const leaf = `paste-${(pictures.size + 1).toString(16).padStart(16, "0")}.jpg`;
          pictures.set(leaf, URL.createObjectURL(new Blob([picture.bytes], { type: picture.contentType })));
          return { leaf };
        },
        setProperty: async (path: string, key: string, value: string | null) => (write(path, [[key, value]]), null),
        setProperties: async (path: string, changes: readonly (readonly [string, unknown])[]) => (write(path, changes), null),
      },
    } as unknown as FolderPageHost;
  }, [notes, bodies, seatIO, botRun, mail, pictures]);
  // Each bot's health, as the workspace's webhook list and routine state would give it: Grok Bot's webhook answered,
  // Capabilities checked in from Muse 4 minutes ago, and Finance, a Poke bot, has no webhook saved yet.
  const lookups = useMemo(() => {
    const now = Date.now();
    const hooks: HookRow[] = [{ bot: "Grok Bot", host: "bot.example.com", headerEnds: null, setByName: "Ada", lastCallAt: now - 20 * 60_000, lastCallOk: true, lastCallStatus: 200, canReplace: true }];
    return botLookups(hooks, { week: "2026-12-07", routines: [], usage: [], checks: [{ bot: "Capabilities", at: now - 4 * 60_000 }], inbox: [
      { bot: "Grok Bot", count: 3, unread: 1 },
      // `?offline=1`: Pipeline, which Context runs, has had mail waiting since long past its window.
      ...(param("offline") === "1" ? [{ bot: "Pipeline", count: 2, unread: 2, unreadSince: now - 5 * HOUR }] : []),
    ] }, now);
  }, []);
  return { host, lookups };
}

export function BotsPageFixture() {
  const { host, lookups } = useBotsFixtureHost(param("tex") === "only" ? [] : CARDS);
  return (
    <BotsFixturePage host={host} lookups={lookups} />
  );
}

/** The page alone, for a window that holds the host itself so its side panel reads the same lookups. */
export function BotsFixturePage({ host, lookups }: ReturnType<typeof useBotsFixtureHost>) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  // `?bot=<slug>` (or the phone fixture route `screen=bot-harness`) opens that bot's settings page directly with
  // Harness, never the phone's bot chat; fixture-only, on invented cards.
  const focusBot = param("bot") ?? (param("screen") === "bot-harness" ? "architect" : null);
  const [path, setPath] = useState(focusBot ? `bots/${focusBot}` : directory && ["owner", "empty", "waiting", "error"].includes(directory) ? "bots/ada" : directory === "other" ? "bots/lin" : "bots");
  const listing = focusBot
    ? { ...LISTING, path: `bots/${focusBot}`, entries: [] }
    : directory
      ? { ...LISTING, path, entries: path === "bots" ? (directory === "first" ? ["lin", "scout"] : ["ada", "lin", "scout"]).map((name) => entry("folder", "bots/" + name, name)) : [] }
      : LISTING;
  return (
    // A page of the console's, as `DocumentSurface` draws one, so a chat pushed over it on a phone brings it back.
    <View style={[styles.page, { backgroundColor: colors.surface }]}>
      <PageSlide pageKey="bots" directionOf={() => "none"} testID="page-slide">
        <ScrollView style={[styles.page, { backgroundColor: colors.surface }]} contentContainerStyle={{ padding: width < 700 ? 16 : 48 }}>
          <View style={styles.inner}>
            <BotLookupsScope lookups={lookups}>
              <FolderView entry={entry("folder", path, baseName(path))} listing={listing} canSetVisibility contextLabel="@supa" onSelect={directory ? setPath : () => {}} page={host} />
            </BotLookupsScope>
          </View>
        </ScrollView>
      </PageSlide>
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 }, inner: { maxWidth: 1100, width: "100%", alignSelf: "center" } });
