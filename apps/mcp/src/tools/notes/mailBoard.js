/**
 * Posting on the workspace board (`packages/shared/src/mailBoard.cjs`; projects/agent-mail-v2, change 10, approved by
 * Seyi 2026-12-05). The board is `board.md`, a mail note like any other, so a post is `write { action: "mail" }` with
 * that path and goes through `mail.js` unchanged. Three things differ, all here:
 *
 *   - **It is made by its first post** when a workspace has none, through `toolWriteNote` like any save, at `team`:
 *     the approved doc makes the board this workspace's members' and bots' by definition. Only a new note is made so
 *     (`mustCreate`), holding nothing but its first words, so no existing note is ever widened, and a board someone
 *     later set private stays private and takes no posts.
 *   - **A post is checked before anything is written** (`boardPostRefusal`): the board must be `team`, a post is never
 *     an ask and goes to everyone, and it carries no personal data or secrets.
 *   - **Each post drops the threads older than 30 days** (`pruneBoard`), in the same save, so the board keeps what its
 *     rule says without a job of its own.
 */

import comments from "../../../../../packages/shared/src/comments.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";
import board from "../../../../../packages/shared/src/mailBoard.cjs";
import { normalizePath } from "../../notes/paths.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";

const { parseMail } = mail;
const { BOARD_KEPT_DAYS, BOARD_PATH, boardPostRefusal, isBoardPath, pruneBoard } = board;

/** The board's first words, above its mail. */
export const BOARD_INTRO = `# Board\n\nAnnouncements and FYIs for this workspace's members and bots. Posts are kept ${BOARD_KEPT_DAYS} days. Never asks, personal data or secrets: to ask, mail one reader.\n`;

/** Whether a mail call names the board. */
export const isBoardCall = (path) => isBoardPath(normalizePath(path) ?? path);

/**
 * Makes `board.md` when the workspace has none. Answers `"made"`, `"there"`, or an error's text. Only `board.md`:
 * a typo of it stays "not found".
 */
export async function makeBoardNote(store, scope, rules, overrides, path) {
  if (!isBoardCall(path)) return "not_board";
  const read = await toolReadNote(store, scope, rules, overrides, BOARD_PATH);
  if (!read?.isError) return "there";
  const written = await toolWriteNote(store, scope, rules, overrides, { path: BOARD_PATH, content: BOARD_INTRO, visibility: board.BOARD_VISIBILITY, confirm_team_publish: true, summary: "made the workspace board" }, { mailOwn: true, mustCreate: true });
  if (!written?.isError) return "made";
  const again = await toolReadNote(store, scope, rules, overrides, BOARD_PATH);
  return again?.isError ? (written?.content?.[0]?.text ?? "could not make the board") : "there";
}

/**
 * Why this line may not go on the board, or null; null too for any note that is not the board. A join, a leave and a
 * thread's close or rename are no post, so only a sent line is checked.
 */
export function boardSendRefusal({ path, visibility, to, mailKind, text }) {
  if (!isBoardPath(path)) return null;
  if (mailKind === "close" || mailKind === "topic" || mailKind === "ack") return visibility === board.BOARD_VISIBILITY ? null : boardPostRefusal({ visibility, to: "everyone", mailKind: "note", text: "" });
  return boardPostRefusal({ visibility, to, mailKind, text });
}

/** The board's text with every thread older than 30 days taken out; the text itself for any other note. */
export function withBoardPruned(path, text, nowMs = Date.now()) {
  if (!isBoardPath(path)) return text;
  const changes = pruneBoard(parseMail(text).events, nowMs);
  return changes.length === 0 ? text : comments.applyChanges(text, changes);
}
