export interface BotApp {
  readonly label: string;
  readonly reach: "webhook" | "mail";
  readonly why: string;
  /** false: its webhook lands in its own chat, so it keeps no relay routine and no 15-minute job. */
  readonly relay: boolean;
  /** How it gets its own picture as a file: "grok" (a shared folder, with a lock) or "ask" (from its person). */
  readonly picture: "grok" | "ask";
  /** Where its app adds a remote MCP server, said before the address. */
  readonly connect?: string;
  /** Its webhook's address, when its app has one fixed address. */
  readonly address?: string;
  /** How its person makes the key its webhook checks, and where they save it. */
  readonly key?: string;
  /** The same, said of the bot in the third person, for the bot guide. */
  readonly keyGuide?: string;
}
export declare const BOT_APPS: Readonly<Record<string, BotApp>>;
/** The key of the app a `bot:` names (by key or label, any case), or null for an open type. */
export declare function appKey(kind: unknown): string | null;
export declare function appOf(kind: unknown): BotApp | null;
export declare function reachOf(reach: unknown, kind: unknown): "webhook" | "mail";
export declare function relays(kind: unknown): boolean;
export declare function checkInSteps(input: { holder: string; kind?: string; workspace?: string }): string[];
