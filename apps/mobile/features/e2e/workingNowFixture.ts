import type { ConsoleData } from "../console/types";

/**
 * `?at=working-now`: people and agents working in the workspace, so the line at
 * the foot of the file tree is there and its list opens. A long name, an agent
 * no bot answers for, and more people than are named.
 */
export function workingNow(data: ConsoleData): ConsoleData {
  const now = Date.now();
  const agent = { color: null, at: now - 4000, kind: "write" as const, path: "1-projects/context-lc.md", reads: 0, writes: 1 };
  return {
    ...data,
    agents: {
      marks: [],
      people: [
        { id: "ada", name: "Ada", color: "#7a5cc0", self: true },
        { id: "ana", name: "Ana", color: "#2f8f6b", self: false },
        { id: "max", name: "Maximiliana Featherstonehaugh-Cholmondeley", color: null, self: false },
      ],
      peopleCount: 5,
      agents: [
        { ...agent, id: "finance", name: "Finance", bot: "finance" },
        { ...agent, id: "unbound", name: "@ana", unbound: true, at: now - 3 * 60_000, kind: "read", reads: 4, writes: 0 },
        { ...agent, id: "planner", name: "Quarterly planning assistant for the studio", bot: "planner", at: now - 9 * 60_000, path: "1-projects/2026_Q4_board_budget_final_version_reviewed.md" },
      ],
    },
  };
}
