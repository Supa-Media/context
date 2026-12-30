/**
 * Every state of the quiet line at the foot of the page, and the page with no storage, for
 * `app-frame-visual`: `at=line-…` below, `&empty=1` with no note open. The words are the app's own.
 */
import { noticeLine, unfinishedLine, unsavedLine } from "../console/files/quietLines";
import { contextMoveLine } from "../console/files/contextMoveNotice";
import { collision, needsConnection, timedOut } from "../console/files/fileBrowser/copy";
import { emptyEditor } from "../console/files/editor";
import type { ContextMoveProgress } from "../console/files/browser";
import type { ToastSpec } from "../design/components/Toast";
import type { ConsoleData } from "../console/types";

const MOVE: ContextMoveProgress = {
  id: "m", from: "1-projects/harbor-refit", to: "harbor-refit", destination: "@supa", status: "failed", objects: 0, skipped: [],
};
const ROOT = { path: "", folderDefault: "private" as const, entries: [], truncated: false, manifestUsable: true };
const TAKEN = { kind: "file" as const, path: "roadmap.md", name: "roadmap.md", visibility: "private" as const, inherited: "private" as const, exception: false, readOnly: false };
const press = () => {};
const said = (text: string | null) => (text === null ? null : noticeLine({ id: "said", kind: "problem", text }));

const LINES: Record<string, () => ToastSpec | null> = {
  "line-words": () => unsavedLine("untitled-2026-12-30.md", press),
  "line-unfinished": () => unfinishedLine(MOVE, press),
  "line-move": () => ({ ...contextMoveLine(MOVE)!, id: "move", action: "Try again", undo: press }),
  "line-left": () => ({ ...contextMoveLine({ ...MOVE, status: "complete", objects: 9, skipped: [{ path: "harbor-refit/keys.md", reason: "encrypted" }] })!, id: "left" }),
  "line-name": () => said(collision({ "": { ...ROOT, entries: [TAKEN] } }, "", "roadmap.md")),
  "line-offline": () => said(needsConnection("share")),
  "line-late": () => said(timedOut("move")),
  "line-none": () => null,
};

export const isQuietLineState = (at: string | undefined): at is string => at === "no-storage" || (at !== undefined && at in LINES);

export function quietLineState(data: ConsoleData, at: string, empty: boolean): ConsoleData {
  const files = { ...data.files, ...(empty ? { selectedPath: null } : {}) };
  if (at === "no-storage") return { ...data, storage: null, files: { ...files, selectedPath: null, listings: { "": ROOT }, editor: emptyEditor } };
  const line = LINES[at]!();
  return { ...data, files: { ...files, toasts: line === null ? [] : [line] } };
}
