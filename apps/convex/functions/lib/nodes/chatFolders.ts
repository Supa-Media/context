/**
 * The name a chat's grant holds. Guest mode is retired: a chat with people who aren't all here reads its home
 * (`lib/textGroupHomeOnly.ts`), and nothing else of the workspace. The workspace's object reads the rows a chat holds
 * through this name as `team` and every other row as `private` (`apps/mcp/src/workspaceStore/chatRules.js`).
 */

/**
 * The name a chat's grant holds, so the gateway judges the rules as folded for it. Shaped like a row token, and spelled with letters no row id has. Mirrored in `apps/mcp/src/privacy/engine.js`.
 */
export const READS_AS_CHAT = "@#reads-as-chat";

/** As a granted name is stored and sent: without its `@`. */
export const READS_AS_CHAT_NAME = READS_AS_CHAT.slice(1);

/** Whether these names (with or without `@`) are a chat's. */
export function readsAsChat(names: Iterable<string> | undefined): boolean {
  for (const name of names ?? []) if (name === READS_AS_CHAT || name === READS_AS_CHAT_NAME) return true;
  return false;
}
