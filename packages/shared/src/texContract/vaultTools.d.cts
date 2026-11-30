export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required: string[] };
  annotations: { openWorldHint: boolean };
}
export const FILL_LOGIN_TOOL: "fill_login";
export const MAX_FILLS_PER_TURN: number;
export const FILL_LOGIN_DEFINITION: ToolDefinition;
export const FILL_CARD_TOOL: "fill_card";
export const MAX_CARD_FILLS_PER_TURN: number;
export const FILL_CARD_DEFINITION: ToolDefinition;
export const MAKE_LOGIN_TOOL: "make_login";
export const MAX_NEW_LOGINS_PER_TURN: number;
export const MAKE_LOGIN_DEFINITION: ToolDefinition;
