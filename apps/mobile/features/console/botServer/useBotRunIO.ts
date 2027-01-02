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
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { askMailGatewayFor } from "../appDoors/mail/io";
import { MCP_ENDPOINT } from "../placeholderData";
import { openRouterModelsOf, runOrderOf, runPlaceOf, workItemsOf, type BotRunIO, type NetworkSecret, type Refused, type RunHealth, type RunKey, type RunNow, type RunState, type RunStatus } from "../appDoors/bots/server";
import { computersReader } from "./botComputersIO";

export type { BotLogins, BotRunIO, ManagedSetup, NetworkSecret, NewNetworkSecret, Refused, SetupAnswer, SharedLoginCount, TestedProvider } from "../appDoors/bots/server";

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
