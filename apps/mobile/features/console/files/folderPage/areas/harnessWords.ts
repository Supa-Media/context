import { HARNESS_LABEL, modelOf } from "@context/shared/src/botRunner.cjs";

/** The Harness picker's choices and provider words shared by the setup screen and its shared-login states. */
export const choices = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
] as const;
export type Target = (typeof choices)[number]["id"];
export type ProviderId = "claude" | "codex" | "google";
export const PROVIDER_OF: Record<Target, ProviderId> = { "claude-code": "claude", codex: "codex", antigravity: "google" };
export const labelOf = (model: string) => modelOf(model)?.label ?? model;

/** One name per provider for the shared-login list and sentences (the picker keeps its own "Antigravity" button). */
export function displayName(value: string | undefined): string {
  if (value === "claude" || value === "claude-code") return "Claude Code";
  if (value === "codex") return "Codex";
  if (value === "google" || value === "antigravity") return "Google";
  return (value !== undefined && HARNESS_LABEL[value as keyof typeof HARNESS_LABEL]) || value || "";
}
export const planOf = (provider: ProviderId) => (provider === "codex" ? "ChatGPT" : provider === "claude" ? "Claude" : "Google");
export const sharedNameOf = (provider: ProviderId) => (provider === "codex" ? "ChatGPT" : provider === "claude" ? "Claude" : "Google");
