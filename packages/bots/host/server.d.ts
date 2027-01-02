export const MCP_ENDPOINT: string;

/** What a bot's Computer row needs to list a computer and say who can use it. */
export interface Machine {
  readonly id: string;
  readonly name: string;
  readonly state: "online" | "offline" | "paused" | "notReady" | "pending";
  readonly bots: "none" | "mine" | "workspace";
  readonly canBots: boolean;
  readonly mine?: boolean;
}

/** One saved webhook as the list answers it: never the address or a secret. */
export interface HookRow {
  bot: string;
  host: string;
  headerEnds: string | null;
  setByName: string;
  lastCallAt: number | null;
  lastCallOk: boolean | null;
  lastCallStatus: number | null;
  canReplace: boolean;
}

export function useBotHookList(workspaceId: string): readonly HookRow[] | undefined;
export function useBotHookSaves(workspaceId: string, bot: string): {
  save(address: string, headerLine: string, signingKey: string): Promise<void>;
  test(): Promise<{ ok: boolean; status: number }>;
  remove(): Promise<void>;
};
