import { agentShown } from "../../faces/botIdentity";
import { CONSOLE_CLIENT_NAME, toolNameOf } from "./agentKind";
import type { MapHub } from "./types";

/** One member row, as `listMembers` sends it. */
export type HubMember = { userId: string; name?: string; isMe: boolean };

/**
 * The all-workspaces hub from the console's data: how many people are
 * in each workspace with a few of their faces, and your agents that are at
 * work right now, each with every workspace it is working in. An agent
 * sitting idle is not drawn at all.
 *
 * Each agent is who it is, as the gateway names it: its bot ("Finance"), else
 * the person whose connection it is ("@seyi"), never the app it runs in (Seyi,
 * 2026-12-05; `faces/botIdentity.ts`). So the agents come from what is at
 * work, not from the list of connected apps: since #280 an agent's name is
 * never its client's, and one connection may be several bots.
 *
 * Only your own connections live (`agentsAtWork` keeps the gateway's `self`):
 * an owner is shown everyone's grants, and a colleague's agent drawn beside you
 * would read as yours. The app itself, the console and the desktop app on your
 * computers, is your own hand, not an agent: the gateway never lists the
 * console as one, and a name the console's own client is recorded under is
 * left out here.
 */
export function hubFrom(input: {
  contexts: ReadonlyArray<{ id: string; slug: string }>;
  /** Members per workspace id; a workspace whose list has not come yet is left out. */
  members: ReadonlyMap<string, readonly HubMember[]>;
  /**
   * Your agents at work now, or at the playhead in a replay, by name and
   * workspace (`agentsAtWork`). An agent is drawn only while one of these is
   * it, and only to the workspaces it is working in (Dev2, 2026-10-12: "they
   * should only ever be shown when they are actively working in a workspace").
   */
  working: ReadonlyArray<{ name: string; bot?: string; workspaceId?: string }>;
}): MapHub {
  const known = new Set(input.contexts.map((c) => c.id));
  const workspaces: MapHub["workspaces"] = {};
  for (const [id, rows] of input.members) {
    workspaces[id] = {
      people: rows.length,
      faces: rows.filter((r) => !r.isMe).map((r) => r.name ?? r.userId),
    };
  }
  const agents = new Map<string, { id: string; name: string; bot?: string; workspaceIds: string[] }>();
  for (const one of input.working) {
    if (one.workspaceId === undefined || !known.has(one.workspaceId)) continue;
    if (toolNameOf(one.name) === CONSOLE_CLIENT_NAME) continue;
    // One face per bot, else per person: two lines of the same bot are one agent at work.
    // Keyed by the bot, else by the person whose grant it is on: an internal id, never drawn (the face and name are
    // `agentShown`'s, "@seyi (unbound)").
    const key = one.bot ?? hubKey(one.name);
    const agent = agents.get(key) ?? { id: `agent:${key}`, name: one.name, ...(one.bot === undefined ? {} : { bot: one.bot }), workspaceIds: [] };
    if (!agent.workspaceIds.includes(one.workspaceId)) agent.workspaceIds.push(one.workspaceId);
    agents.set(key, agent);
  }
  return { workspaces, agents: [...agents.values()] };
}

/**
 * How long after its last read or write an agent still counts as at work:
 * the gateway's own live window (`AGENT_ACTIVITY_WINDOW_MS` in
 * `apps/mcp/src/agentActivity.js`), so the middle of the map and the
 * sidebar's "working now" agree.
 */
export const AGENT_AT_WORK_MS = 5 * 60_000;

/**
 * Which of the map's actors are your own agents at work. Live, the gateway
 * marks the caller's own (`self`), and the last signal must be inside the
 * window; in a replay the actors are already the ones at the playhead, and an
 * event says nothing of whose it was, so every agent there counts.
 */
export function agentsAtWork(
  actors: ReadonlyArray<{ kind: "person" | "agent"; name: string; bot?: string; workspaceId?: string; self?: boolean; at: number }>,
  live: { now: number } | null,
): Array<{ name: string; bot?: string; workspaceId?: string }> {
  return actors
    .filter((a) => a.kind === "agent" && (live === null || (a.self === true && live.now - a.at <= AGENT_AT_WORK_MS)))
    .map((a) => ({ name: a.name, ...(a.bot === undefined ? {} : { bot: a.bot }), ...(a.workspaceId === undefined ? {} : { workspaceId: a.workspaceId }) }));
}

/** One agent at work's key: its bot's name, else its person's handle. */
function hubKey(name: string): string {
  const shown = agentShown(name);
  return shown.kind === "unbound" ? shown.person : shown.bot.name;
}
