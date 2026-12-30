/**
 * The sentences a copy, a move or an archive is refused with because of who could open the result. Each is fixed, and
 * names no person and no note. The notice asked for beforehand says the same ones (`nodes/opening.ts`).
 */

export const COPY_NOT_ALLOWED = "You can't copy this here, because some people here can't open the original.";
export const CHAT_COPY_NOT_ALLOWED = "You can't copy this here, because some people here aren't in its group chat.";
export const CHAT_MOVE_NOT_ALLOWED = "You can't move this here, because some people here aren't in its group chat.";

/** Why a move isn't made (`moveOutcome` in `apps/mcp/src/privacy/landing.js`), and an archive, whose person named no place. */
export const MOVE_REFUSALS = {
  MOVE_NOT_ALLOWED: "You can't move this here, because some people here can't open it.",
  MOVE_VIEW_ONLY: "You can't move this, because you can only view the folder it's in.",
} as const;
export const ARCHIVE_REFUSALS = {
  MOVE_NOT_ALLOWED: "You can't archive this, because some people in the Archive can't open it. Ask an owner to archive it.",
  MOVE_VIEW_ONLY: "You can't archive this, because you can only view the folder it's in.",
} as const;
export type MoveRefusal = keyof typeof MOVE_REFUSALS;
export const isMoveRefusal = (code: string): code is MoveRefusal => Object.hasOwn(MOVE_REFUSALS, code);

/** Whether somebody who isn't an owner may copy into a folder shared by a list. Remove with its flag. */
export const COPY_INTO_SHARED_FLAG = "files.copy-into-shared";
/** Whole-folder moves (`packages/shared/src/texShared/flags.cjs`): a folder move carries hidden items too. */
export const WHOLE_FOLDER_MOVES_FLAG = "files.whole-folder-moves";
