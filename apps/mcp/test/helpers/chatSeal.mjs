// The chat homes folder's seal as the control plane draws it in every workspace (`apps/convex/functions/lib/nodes/
// sealedChats.ts` `withSealedChats`, Sayo, 2026-11-30): the rules a test pushes beside an access set carry it, as
// Convex's do, so the object's own rendering (`workspaceStore/accessRows.js`) is at parity with them.
export const CHAT_SEAL_ROW = Object.freeze({ path: "tex/groups", noteId: "sealed-chats", kind: "folder", grantees: [], sealed: true });

/** `rows` with the seal added, for `renderAccess`. */
export function withChatSeal(rows) {
  return [...rows, CHAT_SEAL_ROW];
}
