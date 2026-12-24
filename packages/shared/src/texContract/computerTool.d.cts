/** Types for `computerTool.cjs`; see that file. */

export declare const COMPUTER_TOOL: "tex_computers";
export declare const MACHINE_TOOL: "tex_machines";
export declare const MACHINE_THUMB_TOOL: "tex_machine_thumb";
export declare const TEX_MACHINE_TOOLS: ReadonlySet<string>;
export declare const TEX_FACTS: "_tex";
export declare const NO_GROUP_LENDING_FLAG: "tex.no-group-lending";
export declare const COMPUTER_DOES: readonly string[];
export declare const COMPUTER_WHEN: readonly string[];
export declare const COMPUTER_BOTS: readonly string[];
export declare const SETUP_SYSTEMS: readonly string[];
export declare const CODING_TOOLS: Readonly<Record<string, string>>;
export declare const CHAT_KEY: RegExp;
export declare const COMPUTER_TOOL_DEFINITION: { name: string; description: string; inputSchema: Record<string, unknown> };
export declare function computerToolDefinition(options?: { lending?: boolean; bots?: boolean }): { name: string; description: string; inputSchema: Record<string, unknown> };
export declare const COMPUTER_SEND_ACTIONS: Readonly<Record<string, { tool: string; summary: string }>>;
export declare function computerToolOffered(session: unknown, group: unknown): boolean;
export declare const COMPUTER_AGENTS: ReadonlySet<string>;
export declare function codeComputers<T>(machines: T[] | null | undefined): T[];
export declare function codeToolComputers<T>(machines: T[] | null | undefined): T[];
