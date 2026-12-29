/** File waiting edits by account. */
import type { CheckedEdit } from "./actions";
import { baseName, displayName, displayPath, parentPath } from "../paths";
import { describeOp } from "../pendingMarks";

export const olderCount = (count: number): string => `${count} older ${count === 1 ? "edit" : "edits"} to check`;

export const olderDetail = (count: number): string =>
  count === 1
    ? "Waiting since before an update. Someone else who used this device may have made this."
    : "Waiting since before an update. Someone else who used this device may have made these.";

export const CANT_OPEN = "This edit can't be opened right now.";
export const CHECK_TITLE = "Check this before you send it";
export const WAITING_BOX = "Waiting on this device";
export const NOW_BOX = "In the note now";
export const SENDING = "Sending…";
export const COULDNT_SEND = "Couldn't send this. It's still waiting on this device.";
export const COULDNT_DISCARD = "Couldn't discard this. It's still waiting on this device.";
export const COULDNT_CHECK = "Couldn't check older edits";
export const CHECK_DETAIL = "Some edits waiting on this device could not be checked. Try again.";
export const TRY_AGAIN = "Try again";

const nameOf = (path: string) => displayName(baseName(path));

export const isDelete = ({ edit }: CheckedEdit) => edit.kind === "change" && (edit.op.kind === "trash" || edit.op.kind === "folderTrash");
const deletesFolder = ({ edit }: CheckedEdit) => edit.kind === "change" && edit.op.kind === "folderTrash";
export const isFolder = ({ edit }: CheckedEdit) =>
  edit.kind === "change" && (edit.op.kind === "folder" || edit.op.kind === "folderTrash" || edit.op.kind === "folderArchive" || edit.op.kind === "folderMove");

export function titleOf({ edit, now }: CheckedEdit): string {
  if (edit.kind === "change") return describeOp(edit.op);
  return now === null ? `New note: ${nameOf(edit.path)}` : nameOf(now.path);
}

export function folderOf({ edit, now }: CheckedEdit): string {
  const folder = parentPath(now?.path ?? edit.path);
  return folder === "" ? "in your context root" : displayPath(folder);
}

export function noticeOf(look: CheckedEdit): string {
  if (isDelete(look)) {
    const what = deletesFolder(look) ? "the folder and everything in it" : "the note";
    return `This delete was waiting before an update. Someone else who used this device may have asked for it. If you send it, ${what} goes to the trash under your name.`;
  }
  if (look.edit.kind === "change") {
    return "This change was waiting before an update. Someone else who used this device may have made it. If you send it, it's made under your name.";
  }
  const changed = look.changed ? " The note has changed since this was written." : "";
  return `This was waiting before an update. Someone else who used this device may have written it. If you send it, it's saved under your name.${changed}`;
}

export const discardLabel = (look: CheckedEdit): string => (!isDelete(look) ? "Discard" : deletesFolder(look) ? "Keep folder" : "Keep note");
export const sendLabel = (look: CheckedEdit): string => (isDelete(look) ? "Delete as me" : "Send as me");

export interface Question {
  title: string;
  body: string;
  confirm: string;
}

export function discardQuestion(look: CheckedEdit): Question | null {
  const { edit, now } = look;
  if (isDelete(look)) return null;
  const name = nameOf(now?.path ?? edit.path);
  if (edit.kind === "text") {
    if (now === null) {
      return {
        title: `Discard the new note '${name}'?`,
        body: "This deletes it from this device for good. Someone else may have written it.",
        confirm: "Discard note",
      };
    }
    return {
      title: `Discard this edit to '${name}'?`,
      body: "This deletes it from this device for good. Someone else may have written it.",
      confirm: "Discard edit",
    };
  }
  return {
    title: `Discard this change to '${name}'?`,
    body: "This deletes it from this device for good. Someone else may have made it.",
    confirm: "Discard change",
  };
}

export function sendQuestion(look: CheckedEdit): Question | null {
  const { edit, now, changed } = look;
  if (deletesFolder(look)) {
    return {
      title: `Delete the folder '${nameOf(edit.path)}' now?`,
      body: "Everything in it now goes to the trash under your name, including anything added since.",
      confirm: "Delete folder",
    };
  }
  if (!changed || now === null) return null;
  if (isDelete(look)) {
    return {
      title: `Delete '${nameOf(edit.path)}' now?`,
      body: "The note has changed since this delete was asked for. It goes to the trash, under your name.",
      confirm: "Delete note",
    };
  }
  if (edit.kind === "change") return null;
  return {
    title: `Replace what's in '${nameOf(now.path)}' now?`,
    body: "Sending replaces it with the waiting words, under your name.",
    confirm: "Replace note",
  };
}
