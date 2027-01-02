/**
 * How a bot runs and what it may spend, as the Bots page draws and edits it (`projects/bot-runner`, SUPA-208). Pure:
 * the card's run lines (`@context/shared/src/botRunner.cjs`), the gateway's status answer, the words the spend block
 * and the Setup rows say, and the Add a bot flow's steps. Nothing here holds a credential: a key or a Claude sign-in is
 * handed straight to the gateway, which seals it in the workspace's vault.
 */

import { cardEnvironment } from "@context/shared/src/botEnvironment.cjs";
import {
  BILLING_LABEL,
  CLOUD_HARNESSES,
  COMPUTER_HARNESSES,
  DEFAULT_DAILY_LIMIT,
  MAX_BATCH_MINUTES,
  MIN_BATCH_MINUTES,
  MIN_HELPER_LIMIT,
  MAX_HELPER_LIMIT,
  DEFAULT_HELPER_LIMIT,
  helperLimitOf,
  isOpenRouterId,
  batchMinutesOf,
  DEFAULT_MODEL,
  HARNESS_LABEL,
  MODELS,
  PLAN_LABEL,
  dollars,
  modelOf,
  money,
  providerOf,
  runSettings,
  tokenWords,
  type Billing,
  type Harness,
  type Plan,
  type RunSettings,
  type RunsOn,
} from "@context/shared/src/botRunner.cjs";
import type { PropertyChanges } from "@context/bots/host/folder";
import { ANY_COMPUTER, type RunPlace } from "./botComputers";

export type RunState = "idle" | "waiting" | "running" | "paused" | "off";
export interface RunNow {
  readonly state: RunState;
  readonly spentUsd: number;
  readonly raisedUsd: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly runsToday: number;
  readonly lastRunAt: number | null;
  readonly lastError: string | null;
  /** Nothing answered for today, so no number here is one: never drawn as $0. */
  readonly unread?: true;
  /** The runner's own check (`infra/bot-runner/src/health.js`): `words` is one plain line for the person. */
  readonly health: RunHealth;
  /** Whether its last run's files carry over to the next, and when that run was (`workspace: {kept, at}`). */
  readonly workspace: { readonly kept: boolean; readonly at: number | null };
}
export type RunHealth = { readonly ok: true } | { readonly ok: false; readonly why: string; readonly words: string };
export interface RunKey {
  readonly source?: "environment";
  readonly saved: boolean;
  readonly billing: string | null;
  readonly ends: string | null;
}
/** The gateway's `status` answer: `on: false` while the runner is off for this reader, and nothing new is drawn. */
export type RunStatus = { readonly on: false } | { readonly on: true; readonly manual?: true; readonly active?: {harness:string;model:string}; readonly run: RunNow; readonly key: RunKey; /** A computer bot's run: the computer it is on, or that it waits for one (`botComputers.ts`). Absent where the gateway says neither. */ readonly place?: RunPlace };

/** The harness a card's app runs, where the card names none: a Grok bot is Grok, not Claude Code. */
const APP_HARNESS: Readonly<Record<string, Harness>> = { grok: "grok", hermes: "hermes" };

const unlistedCodex = (id: string) => /^gpt-[a-z0-9][a-z0-9.-]{0,59}$/.test(id) && !modelOf(id);

/** The card's run settings, read with their defaults (`runSettings`), its harness from its app where it names none. */
export function runOfCard(props: Record<string, unknown> | null | undefined, app: string): RunSettings {
  const settings = runSettings(props);
  // The gateway can support newer Codex models than this app bundle.
  // Preserve the saved ID for display without adding it to the local catalog.
  const id = typeof props?.model === "string" ? props.model.trim() : "";
  if (settings.runsOn === "cloudflare" && settings.harness === "codex" && unlistedCodex(id)) {
    return { ...settings, model: id };
  }
  const said = typeof props?.harness === "string" && props.harness.trim() !== "";
  return said ? settings : { ...settings, harness: APP_HARNESS[app.trim().toLowerCase()] ?? settings.harness };
}

/** A server bot whose private model billing is handled by Context. */
export function serverFlash(run: RunSettings): boolean {
  return run.runsOn === "computer" && run.harness === "claude-code" &&
    ((run.billing === "openrouter-key" && run.model === "deepseek/deepseek-v4.1-flash-1214") ||
     (run.billing === "deepseek-key" && run.model === "deepseek-flash"));
}

/** The environment a card's `environment:` line names, or null for none or one that can't be (`botEnvironment.cjs`). */
export function environmentOfCard(props: Record<string, unknown> | null | undefined): string | null {
  const named = cardEnvironment(props);
  return typeof named === "string" ? named : null;
}

/** Whether v1 can start `harness` on Cloudflare. */
export const cloudAllowed = (harness: Harness) => CLOUD_HARNESSES.includes(harness);
/** Whether a lent computer can start `harness`: it runs on the computer's own signed-in Claude Code or Codex. */
export const computerAllowed = (harness: Harness) => COMPUTER_HARNESSES.includes(harness);
export const COMPUTER_ONLY_WORDS = "A computer runs Claude Code and Codex";
export const CLOUD_ONLY_WORDS = "Context runs Claude Code, Codex and Google Antigravity";

/** The billings that can pay for a model's provider. */
export function billingsFor(model: string): Billing[] {
  if (isOpenRouterId(model)) return ["openrouter-key"];
  return modelOf(model)?.provider === "deepseek" ? ["deepseek-key"] : ["subscription", "anthropic-key"];
}

/** The models a billing pays for, in list order. */
export const modelsFor = (billing: Billing) => MODELS.filter((model) => model.provider === providerOf(billing));

/** "$2 / $10": a model's price per million tokens, in and out. */
export const priceWords = (id: string) => {
  const model = modelOf(id);
  return model === null ? "" : `${money(model.inPerM)} / ${money(model.outPerM)}`;
};

/**
 * The card lines an edit writes, only those that change, or why it can't be saved. A billing that can't pay for the
 * model moves the model to that billing's default; a plan is kept only for a subscription.
 */
export function runEdit(run: RunSettings, patch: Partial<RunSettings>): { changes: PropertyChanges } | { error: string } {
  const next: RunSettings = { ...run, ...patch };
  // A card that runs on a computer always says which: "any" until its person names one, and nothing once it leaves.
  const onComputer = next.runsOn === "computer";
  const computer = onComputer ? computerOf(next) : null;
  if (next.runsOn === "cloudflare" && !cloudAllowed(next.harness)) return { error: `${CLOUD_ONLY_WORDS}. Switch Runs on to Self-hosted first.` };
  if (next.runsOn === "computer" && !computerAllowed(next.harness)) return { error: `${COMPUTER_ONLY_WORDS}. Switch Runs on first.` };
  // Unrelated edits can leave a server-selected model untouched.
  const keepCodex = run.harness === "codex" && run.runsOn === "cloudflare" && next.runsOn === run.runsOn &&
    next.model === run.model && unlistedCodex(run.model);
  if (next.harness === "codex" && (next.billing !== "subscription" || (!keepCodex && modelOf(next.model)?.provider !== "openai"))) return { error: "Choose a ChatGPT model in Harness." };
  if (next.harness === "antigravity" && (next.billing !== "subscription" || next.model !== run.model || run.harness !== next.harness)) return {error:"Test a Google model in Harness."};
  if (next.harness !== "antigravity" && next.harness !== "codex" && (next.billing === "openrouter-key" ? !isOpenRouterId(next.model) : modelOf(next.model)?.provider !== providerOf(next.billing))) next.model = DEFAULT_MODEL[providerOf(next.billing)];
  if (next.billing !== "subscription") next.plan = null;
  if (!Number.isFinite(next.dailyLimit) || dollars(next.dailyLimit) === null) return { error: "A daily limit is dollars, more than $0 and up to $5000." };
  if (batchMinutesOf(next.batchMinutes) === null) return { error: BATCH_RANGE_WORDS };
  const lines: [keyof RunSettings, string][] = [
    ["runsOn", "runs_on"],
    ["harness", "harness"],
    ["model", "model"],
    ["billing", "billing"],
    ["plan", "plan"],
    ["dailyLimit", "daily_limit"],
    ["batchMinutes", "batch_minutes"],
  ];
  const changes: (readonly [string, string | null])[] = lines.filter(([field]) => next[field] !== run[field]).map(([field, key]) => [key, next[field] === null ? null : String(next[field])] as const);
  if (onComputer !== (run.runsOn === "computer") || (onComputer && computer !== computerOf(run))) changes.push(["computer", computer]);
  return { changes };
}

/** Clearing an override follows the runner default even if that default changes later. */
export function helperEdit(run: RunSettings, raw: string): { changes: PropertyChanges } | { error: string } {
  const text = raw.trim();
  if (text === "") return { changes: [["helper_limit", null]] };
  const limit = helperLimitOf(text);
  if (limit === null) return { error: `Use a whole number from ${MIN_HELPER_LIMIT} to ${MAX_HELPER_LIMIT}.` };
  return { changes: limit === run.helperLimit ? [] : [["helper_limit", String(limit)]] };
}

export const HELPER_NOTE = `Run ${MIN_HELPER_LIMIT} to ${MAX_HELPER_LIMIT} helpers at once. Clear the field to use the default of ${DEFAULT_HELPER_LIMIT}.`;

export const BATCH_RANGE_WORDS = `Use a whole number from ${MIN_BATCH_MINUTES} to ${MAX_BATCH_MINUTES}.`;
/** "15 min": how long a Cloudflare bot's mail waits for more before it runs. */
export const batchWords = (run: RunSettings) => `${run.batchMinutes} min`;

/** What each Setup row says. */
export const harnessWords = (run: RunSettings) => HARNESS_LABEL[run.harness];
export const modelWords = (run: RunSettings) => modelOf(run.model)?.label ?? run.model;
/** Where it runs, in words: Context runs it (on Cloudflare, which is hosting, not a type of bot; Dev, 2026-12-12), or its person does. */
export const runsOnWords = (runsOn: RunsOn) => (runsOn === "cloudflare" ? "Context managed" : runsOn === "computer" ? "A computer" : "Self-hosted");
/** The computer a card names (`computer:`), "any" where it names none. */
export const computerOf = (run: RunSettings): string => (typeof run.computer === "string" && run.computer.trim() !== "" ? run.computer.trim() : ANY_COMPUTER);
/** What Runs on says under its choices. */
export const runsOnNote = (runsOn: RunsOn, adding = false) =>
  runsOn === "cloudflare" ? "1 instance, started when it has mail. No backup." : runsOn === "computer" ? "Runs on a computer its owner lends to bots, when one has room." : `Runs on your own machine with the runner. ${adding ? "You copy its setup prompt next." : "Setup below."}${adding ? "" : " No backup."}`;
export const billingWords = (run: RunSettings) => run.harness === "antigravity" ? "Google subscription" : run.harness === "codex" ? "ChatGPT subscription" : (run.billing === "subscription" ? (run.plan === null ? "Claude subscription" : PLAN_LABEL[run.plan]) : BILLING_LABEL[run.billing]);
export const keyWords = (key: RunKey) => (key.saved && key.source === "environment" ? "From environment" : key.saved ? `••••${key.ends ?? ""}` : "None yet");
export const PLAN_SHORT: Readonly<Record<Plan, string>> = { pro: "Pro", "max-5x": "Max 5x", "max-20x": "Max 20x" };
/** What each billing pays with, beside it in the Billing list. */
export const BILLING_META: Readonly<Record<Billing, string>> = { subscription: "Your Claude plan", "anthropic-key": "Pay per token", "deepseek-key": "Pay per token", "openrouter-key": "Pay per token" };

/** The spend block's numbers and words. A raise adds to today's limit only; the card's limit is tomorrow's. */
export function spendOf(run: RunSettings, now: RunNow) {
  const limit = run.dailyLimit + now.raisedUsd;
  const pct = limit > 0 ? Math.min(100, Math.round((now.spentUsd / limit) * 100)) : 100;
  return {
    spent: money(now.spentUsd),
    of: `of ${money(limit)} today${run.billing === "subscription" ? ", estimated" : ""}`,
    limit: now.raisedUsd > 0 ? `${money(limit)} today, then ${money(run.dailyLimit)}` : money(run.dailyLimit),
    tokens: `${tokenWords(now.tokensIn)} in · ${tokenWords(now.tokensOut)} out · read-only, input + output`,
    pct,
    atLimit: now.state === "paused" || now.spentUsd >= limit,
    paused: now.state === "paused",
    raised: now.raisedUsd > 0,
    unread: now.unread === true,
  };
}

// ---------- Add a bot ----------

export interface AddDraft {
  readonly name: string;
  readonly role: string;
  readonly harness: Harness;
  readonly model: string;
  readonly billing: Billing;
  readonly plan: Plan;
  /** A pasted API key, held only until Create hands it to the gateway. */
  readonly secret: string;
  readonly limit: string;
  readonly runsOn: RunsOn;
}

export const START_DRAFT: AddDraft = { name: "", role: "", harness: "claude-code", model: DEFAULT_MODEL.anthropic, billing: "subscription", plan: "max-20x", secret: "", limit: String(DEFAULT_DAILY_LIMIT), runsOn: "cloudflare" };

export type AddStep = "name" | "harness" | "model" | "billing" | "connect" | "limit" | "host" | "create";
export const ADD_STEPS: readonly AddStep[] = ["name", "harness", "model", "billing", "connect", "limit", "host", "create"];

export function stepTitle(step: AddStep, d: AddDraft): string {
  if (step === "connect") return d.billing === "subscription" ? "Connect Claude account" : BILLING_LABEL[d.billing];
  return { name: "Name and role", harness: "Harness", model: "Model", billing: "Billing", limit: "Daily limit", host: "Runs on", create: "Create" }[step];
}

/** A draft kept whole after a change: billing follows the model's provider, Runs on what the harness can do. */
export function fixDraft(d: AddDraft): AddDraft {
  if(d.harness==="antigravity")return {...d,secret:"",billing:"subscription",runsOn:"cloudflare"};
  const billings = billingsFor(d.model);
  const billing = billings.includes(d.billing) ? d.billing : billings[0]!;
  const runsOn = (d.runsOn === "cloudflare" && !cloudAllowed(d.harness)) || (d.runsOn === "computer" && !computerAllowed(d.harness)) ? "self-hosted" : d.runsOn;
  return billing === d.billing && runsOn === d.runsOn ? d : { ...d, billing, runsOn };
}

/** Why a step can't go on yet, or null. */
export function stepProblem(step: AddStep, d: AddDraft): string | null {
  if (step === "name" && d.name.trim() === "") return "Give it a name.";
  if (step === "limit" && dollars(d.limit) === null) return "A daily limit is dollars, more than $0 and up to $5000.";
  if (step === "host" && d.runsOn === "cloudflare" && !cloudAllowed(d.harness)) return `${CLOUD_ONLY_WORDS}.`;
  return null;
}

/** The app a new card's `bot:` names: Grok and Hermes are known apps; the others are written as their harness. */
export const appForHarness = (harness: Harness) => APP_HARNESS[harness] === harness ? harness : HARNESS_LABEL[harness];

/** The run lines a new bot's card is written with. */
export function draftChanges(d: AddDraft): PropertyChanges {
  if(d.harness==="antigravity")return [["runs_on","cloudflare"],["harness","antigravity"],["billing","subscription"],["paused","true"],["reach","mail"],["daily_limit",String(dollars(d.limit)??DEFAULT_DAILY_LIMIT)],["role",d.role.trim()||null]];
  return [
    ["runs_on", d.runsOn],
    ...(d.runsOn === "computer" ? ([["computer", ANY_COMPUTER]] as const) : []),
    ["harness", d.harness],
    ["model", d.model],
    ["billing", d.billing],
    ["plan", d.billing === "subscription" ? d.plan : null],
    ["daily_limit", String(dollars(d.limit) ?? DEFAULT_DAILY_LIMIT)],
    ["role", d.role.trim() === "" ? null : d.role.trim()],
  ];
}

/** One summary row of the Create step. */
export function summaryOf(step: AddStep, d: AddDraft, connected: boolean): string {
  if (step === "name") return d.role.trim() === "" ? d.name.trim() : `${d.name.trim()}, ${d.role.trim().charAt(0).toLowerCase()}${d.role.trim().slice(1)}`;
  if (step === "harness") return HARNESS_LABEL[d.harness];
  if(d.harness==="antigravity" && step==="model")return "Choose after sign-in";
  if(d.harness==="antigravity" && step==="billing")return "Google subscription";
  if(d.harness==="antigravity" && step==="connect")return "Connect after creation";
  if (step === "model") return `${modelOf(d.model)?.label ?? d.model} · ${priceWords(d.model)}`;
  if (step === "billing") return d.billing === "subscription" ? `${BILLING_LABEL[d.billing]}, ${PLAN_LABEL[d.plan]}` : BILLING_LABEL[d.billing];
  if (step === "connect") return d.billing === "subscription" ? (connected ? "Signed in, sealed on Create" : "Not yet: connect it after Create") : d.secret.trim() === "" ? "None yet" : "Pasted, sealed on Create";
  if (step === "limit") return `${money(dollars(d.limit) ?? DEFAULT_DAILY_LIMIT)} a day`;
  if (step === "host") return runsOnWords(d.runsOn);
  return "";
}

export const SUMMARY_KEY: Readonly<Record<Exclude<AddStep, "create">, string>> = { name: "Name", harness: "Harness", model: "Model", billing: "Billing", connect: "Account", limit: "Limit", host: "Runs on" };
