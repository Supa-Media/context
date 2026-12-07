/**
 * The agents an owner picker starts with, before a workspace names its own
 * (`agents:` in a projects folder's front note): none of its own. The app
 * offers the workspace's bots in their place (`folderPage/agents.ts`), and the
 * control plane falls back to this when it asks Jev who a note names, so the
 * two agree about what "no list yet" means. Never a model or app name such as
 * Claude or Codex: an owner is a bot by its own name (Seyi, 2026-12-03).
 */
export const DEFAULT_AGENTS: readonly string[] = [];
