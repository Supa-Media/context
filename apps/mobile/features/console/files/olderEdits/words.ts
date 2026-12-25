/** File waiting edits by account. */
import type { CheckedEdit } from "./actions";
import { baseName, displayName, displayPath, parentPath } from "../paths";
import { describeOp } from "../pendingMarks";

export const olderCount = (count: number): string => `${count} waiting to check`;

export const olderDetail = (_count: number): string => "This change is still waiting. Check it before you send it.";

export const CANT_OPEN = "This edit can't be opened right now.";
export const CHECK_TITLE = "Check this before you send it";
export const WAITING_BOX = "Waiting on this device";
export const NOW_BOX = "In the note now";
export const SENDING = "Sending…";
export const COULDNT_SEND = "Couldn't send this. It's still waiting on this device.";
export const COULDNT_DISCARD = "Couldn't discard this. It's still waiting on this device.";
export const TRY_AGAIN = "Try again";

const nameOf = (path: string) => displayName(baseName(path));

export const isDelete = ({ edit }: CheckedEdit) => edit.kind === "change" && (edit.op.kind === "trash" || edit.op.kind === "folderTrash");
const deletesFolder = ({ edit }: CheckedEdit) => edit.kind === "change" && edit.op.kind === "folderTrash";

export function titleOf({ edit, now }: CheckedEdit): string {
  if (edit.kind === "change") return describeOp(edit.op);
  return now === null ? `New note: ${nameOf(edit.path)}` : nameOf(now.path);
}

export function folderOf({ edit, now }: CheckedEdit): string {
  const folder = parentPath(now?.path ?? edit.path);
  return folder === "" ? "in your context root" : displayPath(folder);
}

export const noticeOf = (_look: CheckedEdit): string => "This change is still waiting. Check it before you send it.";

export const discardLabel = (look: CheckedEdit): string => (!isDelete(look) ? "Discard" : deletesFolder(look) ? "Keep folder" : "Keep note");
export const sendLabel = (look: CheckedEdit): string => (isDelete(look) ? "Delete" : "Send");

export interface Question {
  title: string;
  body: string;
  confirm: string;
}

export function discardQuestion(look: CheckedEdit): Question | null {
  const { edit, now } = look;
  if (isDelete(look)) return null;
  const name = nameOf(now?.path ?? edit.path);
  if (edit.kind === "change") {
    return {
      title: `Discard this change to '${name}'?`,
      body: "This change is still waiting. Check it before you send it.",
      confirm: "Discard change",
    };
  }
  return {
    title: now === null ? `Discard the new note '${name}'?` : `Discard this edit to '${name}'?`,
    body: "This change is still waiting. Check it before you send it.",
    confirm: now === null ? "Discard note" : "Discard edit",
  };
}

export function sendQuestion(look: CheckedEdit): Question | null {
  const { edit, now, changed } = look;
  if (deletesFolder(look)) {
    return {
      title: `Delete the folder '${nameOf(edit.path)}' now?`,
      body: "This change is still waiting. Check it before you send it.",
      confirm: "Delete folder",
    };
  }
  if (!changed || now === null) return null;
  if (isDelete(look)) {
    return {
      title: `Delete '${nameOf(edit.path)}' now?`,
      body: "This change is still waiting. Check it before you send it.",
      confirm: "Delete note",
    };
  }
  if (edit.kind === "change") return null;
  return {
    title: `Replace what's in '${nameOf(now.path)}' now?`,
    body: "This change is still waiting. Check it before you send it.",
    confirm: "Replace note",
  };
}
