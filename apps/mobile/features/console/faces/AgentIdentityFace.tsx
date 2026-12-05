/**
 * An agent's face wherever its activity is listed: its bot's own picture (or initial), else its person's face, never
 * the app it runs in, a robot or a colour square (Seyi, 2026-12-03). Which is decided by `agentShown`
 * (`botIdentity.ts`), drawn again as the bot directory fills.
 */

import { useSyncExternalStore } from "react";
import { BotAvatar } from "./BotAvatar";
import { PersonFace } from "./PersonFace";
import { agentShown, botsVersion, subscribeBots } from "./botIdentity";

export function AgentIdentityFace({ name, bot, size, round = false }: { name: string; bot?: string | null; size: number; round?: boolean }) {
  useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  const shown = agentShown(name, bot);
  return shown.kind === "person" ? <PersonFace name={shown.name} size={size} /> : <BotAvatar bot={shown.bot} size={size} round={round} />;
}

/** The name beside that face, redrawn with it. */
export function useAgentShownName(name: string, bot?: string | null): string {
  useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  const shown = agentShown(name, bot);
  return shown.kind === "person" ? shown.name : shown.bot.name;
}
