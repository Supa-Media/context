/**
 * What the one quiet line at the foot of the page says (UI guide, "Undo line"; Dev2, 2026-12-30: nothing above a note).
 *
 * Most of it leaves by itself after eight seconds: a refusal, a failure, something done. What the app keeps working on
 * and can't finish alone stays until it is finished, and gives way to anything newer meanwhile, so there is only ever
 * one of them on screen.
 */
import type { ToastSpec } from "../../design/components/Toast";
import { isNoBucketNotice } from "../panes/browsePane/noBucketNotice";
import { baseName, displayName, opensAsDocument } from "./paths";
import { folderLabel } from "./fileBrowser/copy";

/** `problem` leads with the red "!"; `done` is good news, or how something is coming along. */
export type NoticeKind = "problem" | "done";

export interface Notice {
  text: string;
  kind: NoticeKind;
  id: string;
}

/** A line of one sentence carries no full stop; two keep theirs, or they would run together. */
export function withoutStop(text: string): string {
  const said = text.trim();
  return /^[^.!?]*\.$/.test(said) ? said.slice(0, -1) : said;
}

/** The refusal or answer as a line. Missing storage is said by the page itself (`NoStorage`), except over an open note. */
export function noticeLine(notice: Notice | null, noteOpen = false): ToastSpec | null {
  if (notice === null) return null;
  if (isNoBucketNotice(notice.text)) return noteOpen ? { id: notice.id, icon: "bang", message: "Check workspace hosting" } : null;
  const icon = notice.kind === "done" ? undefined : notice.text.startsWith("You're offline") ? "offline" as const : "bang" as const;
  return { id: notice.id, message: withoutStop(notice.text), ...(icon === undefined ? {} : { icon }) };
}

/** The name a line gives something: a note's without its extension, a folder's without its sort number. */
export function lineName(path: string): string {
  const name = baseName(path);
  return opensAsDocument(path) ? displayName(name) : folderLabel(name);
}

export function unsavedLine(path: string, open: () => void): ToastSpec {
  return { id: `unsaved-${path}`, icon: "bang", message: `Unsaved words in ${lineName(path)}`, action: "Open note", undo: open, stays: true };
}

export function unfinishedLine(move: { id: string; from: string; destination: string }, again: () => void): ToastSpec {
  return {
    id: `unfinished-${move.id}`, icon: "bang", stays: true,
    message: `Couldn't finish moving ${lineName(move.from)} to ${move.destination}`, action: "Try again", undo: again,
  };
}
