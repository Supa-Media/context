/** Types for `botRunner.cjs`; see that file for the reasons. */

import type { BotSystem } from "./texContract/engineChoice.cjs";

export { ANY_COMPUTER, computerOf } from "./texContract/engineChoice.cjs";

export type RunsOn = "self-hosted" | "cloudflare" | "computer";
export type Harness = "antigravity" | "codex" | "claude-code" | "opencode" | "deepseek-cli" | "hermes" | "grok";
export type Billing = "subscription" | "anthropic-key" | "deepseek-key" | "openrouter-key";
export type Plan = "pro" | "max-5x" | "max-20x";
export type Provider = "openai" | "anthropic" | "deepseek" | "openrouter";
export interface RunModel {
  id: string;
  label: string;
  provider: Provider;
  inPerM: number;
  outPerM: number;
}
export interface RunSettings {
  runsOn: RunsOn;
  harness: Harness;
  model: string;
  billing: Billing;
  plan: Plan | null;
  dailyLimit: number;
  /** Minutes a Cloudflare bot's mail waits before a run, 1 to 30. */
  batchMinutes: number;
  /** Maximum concurrent helpers per run, 1 to 20. */
  helperLimit: number;
  warmMinutes: number;
  /** For `runs_on: computer`: `any`, one machine's id, or null when the card's `computer:` is no id. */
  computer: string | null;
  /** Which system runs the bot: `runner` unless its card says `system: tex`. */
  system: BotSystem;
  /** The card's `only_my_computers:` line. */
  onlyMyComputers: boolean;
}

export declare const RUNS_ON: readonly RunsOn[];
export declare const HARNESSES: readonly Harness[];
export declare const CLOUD_HARNESSES: readonly Harness[];
/** What a lent computer can start. */
export declare const COMPUTER_HARNESSES: readonly Harness[];
/** Whether a card says `runs_on: computer`. Never true of a Cloudflare card. */
export declare function runsOnComputer(props: Record<string, unknown> | null | undefined): boolean;
export declare const BILLINGS: readonly Billing[];
export declare const CLAUDE_SIGN_IN: Billing;
export declare const CHATGPT_SIGN_IN: Billing;
export declare const ANTIGRAVITY_SIGN_IN: Billing;
export declare const PLANS: readonly Plan[];
export declare const MODELS: readonly RunModel[];
export declare const DEFAULT_MODEL: Readonly<Record<Provider, string>>;
/** Whether `id` is a model as OpenRouter names one, such as `z-ai/glm-5.4`. */
export declare function isOpenRouterId(id: unknown): boolean;
export declare const DEFAULT_DAILY_LIMIT: number;
export declare const MAX_DAILY_LIMIT: number;
export declare const RAISE_STEP: number;
export declare const MIN_HELPER_LIMIT: number;
export declare const MAX_HELPER_LIMIT: number;
export declare const DEFAULT_HELPER_LIMIT: number;
export declare function helperLimitOf(value: unknown): number | null;
/** A run's container size (SUPA-241). */
export interface Box {
  instance: string;
  label: string;
  vcpu: number;
  memoryGiB: number;
  helpers: number;
  /** Helpers that fit beside the main run and one heavy command (SUPA-317). */
  besideHeavy: number;
  /** Heavy commands that may run at once (SUPA-317). */
  heavySlots: number;
  /** US dollars per running hour. */
  perHour: number;
}
export declare const BOXES: readonly Box[];
export declare const BOX_SCALING: boolean;
export declare function boxFor(helperLimit: number, scaling?: boolean, classes?: boolean): Box;
export declare function boxParts(box: Box, helperLimit: number): string[];
export declare const MIN_BATCH_MINUTES: number;
export declare const MAX_BATCH_MINUTES: number;
export declare const DEFAULT_BATCH_MINUTES: number;
export declare const MAX_WARM_MINUTES: number;
export declare const HARNESS_LABEL: Readonly<Record<Harness, string>>;
export declare const BILLING_LABEL: Readonly<Record<Billing, string>>;
export declare const PLAN_LABEL: Readonly<Record<Plan, string>>;
export declare function modelOf(id: unknown): RunModel | null;
export declare function providerOf(billing: Billing): Provider;
export declare function dollars(value: unknown): number | null;
export declare function batchMinutesOf(value: unknown): number | null;
export declare function warmMinutesOf(value: unknown): number | null;
/** The Claude model a bot on our own models thinks with, from its card. */
export declare function ourModelOf(props: Record<string, unknown> | null | undefined): string;
export declare function runSettings(props: Record<string, unknown> | null | undefined): RunSettings;
export declare const DEFAULT_FALLBACK_MODEL: string;
export declare const DEFAULT_CLAUDE_FALLBACK_MODEL: string;
export declare const DEFAULT_GOOGLE_FALLBACK_MODEL: string;
/** The settings (Codex, or Claude Code for a Codex card) a Cloudflare run falls back to when its own harness can't run, or null. */
export declare function fallbackOf(props: Record<string, unknown> | null | undefined): RunSettings | null;
export declare function fallbacksOf(props: Record<string, unknown> | null | undefined): RunSettings[];
export declare function sharesAccounts(props: Record<string, unknown> | null | undefined): boolean;
export declare function runsOnCloudflare(props: Record<string, unknown> | null | undefined): boolean;
export declare function costOf(model: string, tokensIn: number, tokensOut: number): number;
export declare function tokenWords(count: number): string;
export declare function money(amount: number): string;
export declare function spendDay(at?: number): string;
