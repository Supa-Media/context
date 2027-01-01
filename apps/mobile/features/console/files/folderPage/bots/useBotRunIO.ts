/**
 * The bot runner's reads and sets for the Bots page (`projects/bot-runner`, SUPA-208): `POST /app/bots/run` beside the
 * MCP endpoint, with the console grant, as `useSeatIO.ts` asks `/files/seat`. A key or a Claude sign-in code passes
 * through here once, in the request body, to the gateway, which seals it in the workspace's vault; nothing keeps it.
 *
 * Injectable: the page takes any `BotRunIO`, so a fixture or a test hands in its own.
 */

import { botKey, botEnvironmentStatus, botEnvironmentDisconnect, botEnvironmentOpenRouterShare, botLoginsStatus, botLoginsApprove, botLoginsWithdraw, botRestart } from "@context/sdk/operations";
import type { Id } from "@context/convex/_generated/dataModel";
import { useMemo, useRef } from "react";
import { useConsoleGrant } from "../../../../agent/useConsoleGrant";
import { askMailGatewayFor } from "../../../mail/page/useMailNotes";
import { MCP_ENDPOINT } from "../../../placeholderData";
import { runPlaceOf, type RunComputer } from "./botComputers";
import { computersReader } from "./botComputersIO";
import { openRouterModelsOf, type OpenRouterModel } from "./openRouterModels";
import { workItemsOf, type WorkAct, type WorkItem } from "./botWork";
import { runOrderOf, type ProviderId, type RunOrder } from "./runOrder";
import type { RunHealth, RunKey, RunNow, RunState, RunStatus } from "./runSetup";

export type Refused = { readonly error: string; readonly retryAt?: number };

export interface SharedLoginCount {
  readonly count: number;
  readonly healthy: number;
  readonly nextAt: number | null;
  readonly models?: readonly string[];
}
export interface TestedProvider {
  readonly id: string;
  readonly name: string;
  readonly harness: string;
  readonly model?: string;
}

import type { RunSettings } from "@context/shared/src/botRunner.cjs";

export interface SetupAnswer {
  error?: string;
  warning?: string;
  previous?: string;
  connected?: boolean;
  revision?: string;
  state?: string;
  loginId?: string;
  code?: string;
  models?: string[];
  testId?: string;
  current?: RunSettings;
  active?: { harness: string; model: string };
  ok?: boolean;
  openRouter?: { saved: boolean; recipients?: string[] };
  /** Account pool returned by environment-status. */
  signIns?: Array<{
    harness: string;
    accounts: Array<{ account: string; connected: boolean; resting: boolean; restingUntil: number | null }>;
  }>;
  /** Browser/device details returned by environment-login-start. */
  url?: string;
  account?: string;
  /** A shared-login limit's next free time, in milliseconds. */
  retryAt?: number;
  /** SUPA-361, behind bots.shared-harness: shared login counts per provider, own sign-ins, environment, changeability. */
  shared?: { readonly claude: SharedLoginCount; readonly codex: SharedLoginCount; readonly google: SharedLoginCount };
  own?: { readonly claude: boolean; readonly codex: boolean; readonly google: boolean };
  environment?: string | null;
  canChange?: boolean;
  /** SUPA-361 shared mode: the Anthropic model a switch to shared Claude uses (status.previous stays exact). */
  claudeTarget?: string;
  /** What a passed test will try on the next run, main first. */
  tries?: readonly TestedProvider[];
  cardHadFallbacks?: boolean;
  sharedOnly?: boolean;
  oldMain?: string;
  newMain?: string;
}
export type ManagedSetup = (body: Record<string, string>) => Promise<SetupAnswer>;

export interface BotRunIO {
  managed?: ManagedSetup;
  shareOpenRouter?(bot: string, environment: string, recipient: string, allow: boolean): Promise<boolean>;
  /** In-memory mail when the bot panel has no live workspace. */
  readonly mail?: { read(path: string): Promise<{ text: string; etag?: string }>; write(path: string, text: string, expectedEtag?: string): Promise<unknown> };
  /**
   * The computers of the bot's workspace the reader can see, for a bot that runs on one (`runs_on: computer`) or that
   * Tex answers for; null
   * where they couldn't be read. Absent where there are none to ask for, and the card then offers no computer.
   */
  computers?: () => Promise<readonly RunComputer[] | null>;
  /** The bot's run and its sealed key, `{ on: false }` while the runner is off, or null when it couldn't be read. */
  status(bot: string): Promise<RunStatus | null>;
  /** The bot's work list (SUPA-367), or null from a gateway that has none to give. Absent with no gateway to ask. */
  work?: (bot: string) => Promise<{ items: readonly WorkItem[] } | Refused | null>;
  /** Answers, approves, stops or restarts one item. */
  workAct?: (bot: string, id: string, act: WorkAct) => Promise<{ ok: true } | Refused>;
  /** Every model an OpenRouter key can run the bot on, or null when the list couldn't be read. */
  openRouterModels?: (bot: string) => Promise<readonly OpenRouterModel[] | null>;
  /** Drops the bot's kept workspace, so its next run starts from a fresh container. */
  wake(bot: string): Promise<{ ok: true } | Refused>;
  urgent(bot: string): Promise<{ sender: string; at: string; path: string } | Refused>;
  /**
   * The app chat's ticket (SUPA-267): stages the reader's next line to any bot they can mail as urgent, and answers the
   * sender, time and note path that line must carry. The gateway decides all three from the session.
   */
  chat(bot: string): Promise<{ sender: string; at: string; path: string } | Refused>;
  reset(bot: string): Promise<{ dropped: boolean } | Refused>;
  /** Adds the raise step to today's limit. */
  raise(bot: string): Promise<{ raisedUsd: number } | Refused>;
  /** Seals a new API key (or a Claude token) for the bot; answers its last four characters. */
  key(bot: string, billing: string, secret: string): Promise<{ ends: string | null } | Refused>;
  /** Starts a Claude sign-in: the page to open, and the id the code is finished with. */
  loginStart(bot: string): Promise<{ loginId: string; url: string } | Refused>;
  loginFinish(bot: string, loginId: string, code: string): Promise<{ ends: string | null } | Refused>;
  /** Whether a bot's logins on its person's computer are approved (`BotLogins.tsx`); null while that is off. */
  logins?: (bot: string) => Promise<BotLogins | null | Refused>;
  /** Approves the version that was shown, or takes the approval back. */
  loginsApprove?: (bot: string, version: string) => Promise<{ ok: true } | Refused>;
  loginsWithdraw?: (bot: string) => Promise<{ ok: true } | Refused>;
  /** An environment's network secrets: hosts and headers, never a value. */
  secrets(bot: string, environment: string): Promise<{ secrets: NetworkSecret[] } | Refused>;
  /** Seals a network secret for one host of the environment (`header` Authorization and `scheme` Bearer when left out). */
  saveSecret(bot: string, secret: NewNetworkSecret): Promise<{ host: string } | Refused>;
  removeSecret(bot: string, environment: string, host: string): Promise<{ removed: boolean } | Refused>;
  /** The model providers its runs try, in the gateway's order; on `environment` (null for none) instead of its card's when given. */
  order?(bot: string, environment?: string | null): Promise<RunOrder | Refused>;
  /** Saves its backups in order; `stale` when the card changed since `revision`. */
  saveOrder?(bot: string, backups: readonly ProviderId[], revision: string): Promise<{ order: RunOrder | null } | (Refused & { stale?: boolean })>;
}

/** The person's yes to a bot's card and environment, on their own computer. */
export interface BotLogins {
  /** The hash of the card and environment as they are now: what Approve approves. */
  readonly version: string;
  readonly approved: boolean;
  /** What changed since the person's last yes, `github` being Context's access to it and `others` a card saved by somebody else or in the app; null when nothing did, or there was none. */
  readonly changed: "card" | "environment" | "both" | "github" | "others" | null;
  /** When that yes was, in milliseconds. */
  readonly approvedAt: number | null;
  readonly environment: string | null;
  /** Whose environment it is (`@ada`), when another person's: the logins are theirs. */
  readonly environmentOwner?: string;
  /** The websites a login is saved for there. */
  readonly hosts: readonly string[];
  /** The environment's GitHub repositories, as `owner/name`. */
  readonly repos: readonly string[];
  /** Its card names a server that somebody else keeps for every bot here. */
  readonly theirServer?: boolean;
  /** Approve covers all of the person's bots in this environment: their own server, kept for bots. */
  readonly all?: boolean;
  /** Such an approval holds now. */
  readonly byAll?: boolean;
  /** Taking it back takes back every bot's. */
  readonly backAll?: boolean;
  /** Approval for this bot follows instruction edits by the owner's bots and connected AI clients. */
  readonly keepInstructions?: boolean;
}

/** A network secret as the gateway lists it: Cloudflare adds `header` to the bot's requests to `host`. */
export interface NetworkSecret {
  readonly environment: string;
  readonly host: string;
  readonly header: string;
  readonly scheme: string;
}
export interface NewNetworkSecret {
  readonly environment: string;
  readonly host: string;
  readonly header?: string;
  readonly scheme?: string;
  readonly secret: string;
}

/** `POST /app/bots/run` beside the MCP endpoint, or null for one this build cannot reach. */
export function botRunUrl(mcpEndpoint: string): string | null {
  try {
    const parsed = new URL(mcpEndpoint);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return `${parsed.origin}/app/bots/run`;
  } catch {
    return null;
  }
}

const STATES: readonly RunState[] = ["idle", "waiting", "running", "paused", "off"];
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : []);
const textOr = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null);

/** The runner's health: ok unless it says plainly that it is not, with its words. */
function healthOf(value: unknown): RunHealth {
  const raw = record(value);
  if (raw === null || raw.ok !== false) return { ok: true };
  return { ok: false, why: textOr(raw.why) ?? "unknown", words: textOr(raw.words) ?? "It needs a look." };
}

/** Whether the bot's workspace is kept, and since its run at `at`; nothing kept unless it says so. */
function workspaceOf(value: unknown): RunNow["workspace"] {
  const raw = record(value);
  return raw !== null && raw.kept === true ? { kept: true, at: typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : null } : { kept: false, at: null };
}

/** The gateway's status answer as the page reads it, or null for anything else. */
export function runStatusOf(body: unknown): RunStatus | null {
  const raw = record(body);
  if (raw === null || typeof raw.on !== "boolean") return null;
  if (!raw.on) return { on: false };
  const run = record(raw.run) ?? {};
  const key = record(raw.key) ?? {};
  const state = STATES.find((each) => each === run.state) ?? "idle";
  const now: RunNow = {
    state,
    spentUsd: num(run.spentUsd),
    raisedUsd: num(run.raisedUsd),
    tokensIn: num(run.tokensIn),
    tokensOut: num(run.tokensOut),
    runsToday: num(run.runsToday),
    lastRunAt: typeof run.lastRunAt === "number" ? run.lastRunAt : null,
    lastError: textOr(run.lastError),
    ...(run.unread === true ? { unread: true as const } : {}),
    health: healthOf(run.health),
    workspace: workspaceOf(run.workspace),
  };
  const sealed: RunKey = { saved: key.saved === true, billing: textOr(key.billing), ends: textOr(key.ends), ...(key.source === "environment" ? { source: "environment" } : {}) };
  const active=record(raw.active);
  const place = runPlaceOf(raw);
  return { on: true, run: now, key: sealed, ...(place === null ? {} : { place }), ...(typeof active?.harness==="string" && typeof active.model==="string"?{active:{harness:active.harness,model:active.model}}:{}), ...(raw.manual === true ? { manual: true as const } : {}) };
}

/** What a refusal says: the gateway's own words, else a plain line. */
export function refusalOf(answer: { status: number; body: unknown } | null, fallback: string): Refused {
  const said = record(answer?.body)?.message;
  const retryAt = record(answer?.body)?.retryAt;
  return {
    error: typeof said === "string" && said !== "" ? said : fallback,
    ...(typeof retryAt === "number" && Number.isFinite(retryAt) ? { retryAt } : {}),
  };
}

type Ask = (body: Record<string, unknown>) => Promise<{ status: number; body: unknown } | null>;

/** The IO over one `ask`, separate from the grant so a test can drive it. */
export function botRunIOOver(ask: Ask): BotRunIO {
  const call = (body: Record<string, unknown>) => ask(body).catch(() => null);
  const ok = (answer: { status: number; body: unknown } | null) => (answer?.status === 200 ? record(answer.body) : null);
  return {
    shareOpenRouter: async (bot, environment, recipient, allow) => {
      const answer = ok(await botEnvironmentOpenRouterShare.call(call, { bot, environment, recipient, allow }));
      return answer?.ok === true && answer.allowed === allow;
    },
    managed: async body => {
      const scope = { bot: body.bot!, environment: body.environment! };
      const answer = body.op === "restart" ? await botRestart.call(call, { bot: body.bot! })
        : body.op === "environment-status" ? await botEnvironmentStatus.call(call, scope)
        : body.op === "environment-disconnect" ? await botEnvironmentDisconnect.call(call, { ...scope, harness: body.harness!, ...(body.account === undefined ? {} : { account: body.account }) })
        : body.op === "key" ? await botKey.call(call, { ...scope, billing: body.billing!, secret: body.secret! })
        : await call(body);
      const data = ok(answer);
      if (body.harness === "antigravity" && body.op === "login-finish") {
        if (answer === null) return { error: "No response from Context. Check the sign-in status before trying again." };
        if (answer.status === 401 || answer.status === 403) return { error: "Sign in to Context as the bot’s owner and reopen this link." };
        if (answer.status === 400) return { error: "Context could not accept the sign-in details. Check that the code belongs to this link." };
        if (data?.on === false) return { error: "The bot runner is unavailable." };
        if (!data) return refusalOf(answer, "Context could not verify the account (HTTP " + answer.status + ").");
      }
      return data && data.on !== false ? data : refusalOf(answer, "Couldn’t reach Setup. Try again.");
    },
    status: async (bot) => {
      const answer = await call({ op: "status", bot });
      return answer?.status === 200 ? runStatusOf(answer.body) : null;
    },
    work: async (bot) => {
      const answer = await call({ op: "work", bot });
      // A gateway that doesn't know the ask refuses its shape: that is no work list, not a list that failed.
      if (answer?.status === 400 || answer?.status === 404 || ok(answer)?.on === false) return null;
      const items = workItemsOf(ok(answer));
      return items === null ? refusalOf(answer, "Its work couldn't be read. Try again.") : { items };
    },
    workAct: async (bot, id, act) => {
      const answer = await call({ op: "work-act", bot, id, do: act.do, ...(act.do === "answer" ? { text: act.text } : {}) });
      return ok(answer)?.ok === true ? { ok: true } : refusalOf(answer, "That didn't go through. Try again.");
    },
    openRouterModels: async (bot) => openRouterModelsOf(ok(await call({ op: "openrouter-models", bot }))),
    raise: async (bot) => {
      const answer = await call({ op: "raise", bot });
      const body = ok(answer);
      return body?.ok === true ? { raisedUsd: num(body.raisedUsd) } : refusalOf(answer, "That didn't raise it. Try again.");
    },
    wake: async (bot) => {
      const answer = await call({ op: "wake", bot });
      return ok(answer)?.ok === true ? { ok: true } : refusalOf(answer, "Couldn't wake the bot. Try again.");
    },
    urgent: async (bot) => {
      const answer = await call({ op: "urgent", bot });
      const body = ok(answer);
      return body?.ok === true && typeof body.sender === "string" && typeof body.at === "string" && typeof body.path === "string"
        ? { sender: body.sender, at: body.at, path: body.path }
        : refusalOf(answer, "Couldn't send urgent mail. Try again.");
    },
    chat: async (bot) => {
      const answer = await call({ op: "chat", bot });
      const body = ok(answer);
      return body?.ok === true && typeof body.sender === "string" && typeof body.at === "string" && typeof body.path === "string"
        ? { sender: body.sender, at: body.at, path: body.path }
        : refusalOf(answer, "Couldn't send. Try again.");
    },
    reset: async (bot) => {
      const answer = await call({ op: "reset", bot });
      const body = ok(answer);
      return body?.ok === true ? { dropped: body.dropped === true } : refusalOf(answer, "That didn't start it fresh. Try again.");
    },
    key: async (bot, billing, secret) => {
      const answer = await botKey.call(call, { bot, billing, secret });
      const body = ok(answer);
      return body?.ok === true ? { ends: textOr(body.ends) } : refusalOf(answer, "That key wasn't saved. Try again.");
    },
    loginStart: async (bot) => {
      const answer = await call({ op: "login-start", bot });
      const body = ok(answer);
      return typeof body?.loginId === "string" && typeof body.url === "string" ? { loginId: body.loginId, url: body.url } : refusalOf(answer, "Claude's sign-in didn't start. Try again.");
    },
    loginFinish: async (bot, loginId, code) => {
      const answer = await call({ op: "login-finish", bot, loginId, code });
      const body = ok(answer);
      return body?.ok === true ? { ends: textOr(body.ends) } : refusalOf(answer, "That code didn't work. Start again and paste the new one.");
    },
    logins: async (bot) => {
      const answer = await botLoginsStatus.call(call, { bot });
      const body = ok(answer);
      // Off, or a gateway that doesn't know the ask: there is no row to draw.
      if (body?.on === false || answer?.status === 400) return null;
      if (body === null || typeof body.version !== "string") return refusalOf(answer, "Check your connection, then try again.");
      return { version: body.version, approved: body.approved === true, changed: body.changed === "card" || body.changed === "environment" || body.changed === "both" || body.changed === "github" || body.changed === "others" ? body.changed : null, approvedAt: typeof body.approvedAt === "number" ? body.approvedAt : null, environment: textOr(body.environment), ...(typeof body.environmentOwner === "string" ? { environmentOwner: body.environmentOwner } : {}), hosts: textsOf(body.hosts), repos: textsOf(body.repos), ...(body.theirServer === true ? { theirServer: true } : {}), ...(body.all === true ? { all: true } : {}), ...(body.byAll === true ? { byAll: true } : {}), ...(body.backAll === true ? { backAll: true } : {}), ...(body.approved === true && body.keepInstructions === true ? { keepInstructions: true } : {}) };
    },
    loginsApprove: async (bot, version) => {
      const answer = await botLoginsApprove.call(call, { bot, version });
      return ok(answer)?.ok === true ? { ok: true } : refusalOf(answer, "That wasn't approved. Try again.");
    },
    loginsWithdraw: async (bot) => {
      const answer = await botLoginsWithdraw.call(call, { bot });
      return ok(answer)?.ok === true ? { ok: true } : refusalOf(answer, "That wasn't taken back. Try again.");
    },
    secrets: async (bot, environment) => {
      const answer = await call({ op: "secrets", bot, environment });
      const list = ok(answer)?.secrets;
      if (!Array.isArray(list)) return refusalOf(answer, "The environment's secrets couldn't be read. Try again.");
      const secrets = list.flatMap((each): NetworkSecret[] => {
        const raw = record(each);
        return raw !== null && typeof raw.host === "string" && typeof raw.header === "string" ? [{ environment, host: raw.host, header: raw.header, scheme: typeof raw.scheme === "string" ? raw.scheme : "" }] : [];
      });
      return { secrets };
    },
    saveSecret: async (bot, secret) => {
      const answer = await call({ op: "secret", bot, ...secret });
      const body = ok(answer);
      return body?.ok === true && typeof body.host === "string" ? { host: body.host } : refusalOf(answer, "That secret wasn't saved. Try again.");
    },
    removeSecret: async (bot, environment, host) => {
      const answer = await call({ op: "secret-remove", bot, environment, host });
      const body = ok(answer);
      return body?.ok === true ? { removed: body.removed === true } : refusalOf(answer, "That secret wasn't removed. Try again.");
    },
    order: async (bot, environment) => {
      const answer = await call({ op: "order", bot, ...(environment === undefined ? {} : { environment }) });
      return runOrderOf(ok(answer)) ?? refusalOf(answer, "Couldn’t load logins. Try again.");
    },
    saveOrder: async (bot, backups, revision) => {
      const answer = await call({ op: "order-save", bot, backups, revision });
      const body = ok(answer);
      if (body?.ok === true) return { order: runOrderOf(record(body.order)) };
      return { ...refusalOf(answer, "Couldn’t save."), ...(record(answer?.body)?.stale === true ? { stale: true } : {}) };
    },
  };
}

export const BOT_RUN_TIMEOUT_MS = 20_000;

export function setupTimeout(body: Record<string, unknown>) {
  // The runner can take 140 seconds for login, model discovery and vault sealing.
  if (body.harness === "antigravity") return 150_000;
  return body.op === "test" || body.op === "login-start" ? 90_000 : BOT_RUN_TIMEOUT_MS;
}

/** The live IO for a workspace, or undefined where the gateway can't be asked. */
export function useBotRunIO(workspaceId: string | undefined): BotRunIO | undefined {
  const latest = useConsoleGrant();
  const grant = useRef(latest);
  grant.current = latest;
  return useMemo(() => {
    const url = botRunUrl(MCP_ENDPOINT);
    if (workspaceId === undefined || url === null) return undefined;
    const id = workspaceId as Id<"workspaces">;
    const token = async (refresh: false | { rejected: string }) => (await grant.current({ workspaceId: id }, refresh)).accessToken;
    return { ...botRunIOOver((body) => askMailGatewayFor({ url, token, body, timeoutMs: setupTimeout(body) })), computers: computersReader(MCP_ENDPOINT, workspaceId, token) };
  }, [workspaceId]);
}
