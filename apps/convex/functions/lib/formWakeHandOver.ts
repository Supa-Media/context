/**
 * Answers saved by the control plane reach the form wake too (forms cut A3 follow-up, Dev 2026-12-07: "create a
 * webhook for each new response"). `docs/decisions/forms/form-wakes.md`.
 *
 * A sheet's save reaches the workspace object's form watch (`apps/mcp/src/workspaceStore/formRows.js`) only when
 * something hands it over: the gateway does for every tool call (`apps/mcp/src/forms/wakeFeed.js`). A public collect
 * link, the app's form submit and an app's sheet save the gateway handed back run through `runFileOperation` instead, so until now the
 * answers that matter most, a stranger's on a published form, woke nobody.
 *
 * This wraps the file operation's store for those operations only: each sheet (`.csv`) it saves is kept in memory for
 * the length of the operation and handed to the workspace's object through its door (`ws.form.saved`) once the write
 * has landed. Nothing is persisted here: the text is never a scheduled job's argument, so no answer is held in the
 * control plane (non-negotiable #1). `own` is always false: a person's or a respondent's save is never Tex's own edit.
 *
 * It never fails or stalls the operation: the bytes have landed before the hand-over, each hand-over waits at most
 * `FORM_HANDOVER_TIMEOUT_MS`, and every failure is swallowed as one lost wake. It runs for every sheet such an
 * operation saves, whether or not a form names it, so how long a public submission takes does not say whether its
 * form wakes anybody. The object decides everything else, and does nothing while `CONTEXT_FORMS_WAKE` is off.
 */

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { consoleWorkspaceClient } from "./workspaceObjects/door";
import { isSheetPath } from "@context/shared/src/fileKinds.cjs";
import { isEncryptedNote } from "../../../mcp/src/encryption/format.js";
import { normalizePath } from "./fileOps";

/** The file operations that save a form's answers or a person's edit to a sheet. */
export const HANDED_OVER_OPERATIONS = new Set(["form", "sheetAppend", "write"]);
/** How long one hand-over may take; the answer has landed already, so past this it is one lost wake. */
export const FORM_HANDOVER_TIMEOUT_MS = 2000;
/** Sheets one operation hands over at most. */
const MAX_SHEETS = 4;

/** `text` is null for a sheet saved locked: the object is told only that, so an app's rows kept of it go. */
type Saved = { path: string; etag: string | null; text: string | null };
type PutStore = { put: (path: string, body: unknown, options?: unknown) => Promise<unknown> };
type FormDoor = {
  saved: (call: { path: string; etag: string | null; text: string; own: boolean; workspaceKind?: string }) => Promise<unknown>;
  locked?: (call: { path: string; etag: string | null }) => Promise<unknown>;
};

const textOf = (body: unknown): string | null =>
  typeof body === "string" ? body : body instanceof Uint8Array ? new TextDecoder().decode(body) : body instanceof ArrayBuffer ? new TextDecoder().decode(new Uint8Array(body)) : null;


async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new Error("form hand-over timed out")), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wraps `store.put` for one operation of `kind`, and answers `handOver()`, which hands the sheets it saved to the
 * workspace's object. For any other kind it changes nothing and `handOver` does nothing.
 */
export function watchSheetSaves(
  store: PutStore,
  kind: string,
  normalize: (path: string) => string | null = normalizePath,
): {
  handOver: (ctx: ActionCtx, workspaceId: Id<"workspaces">, door?: FormDoor | null) => Promise<number>;
  after: <T>(ctx: ActionCtx, workspaceId: Id<"workspaces">, operation: Promise<T>) => Promise<T>;
} {
  const saved: Saved[] = [];
  if (HANDED_OVER_OPERATIONS.has(kind) && typeof store?.put === "function") {
    const put = store.put.bind(store);
    store.put = async (path, body, options) => {
      const result = await put(path, body, options);
      const sheet = typeof path === "string" ? normalize(path) : null;
      const text = textOf(body);
      if (result && sheet !== null && isSheetPath(sheet) && text !== null && saved.length < MAX_SHEETS) {
        const etag = (result as { etag?: unknown })?.etag;
        saved.push({ path: sheet, etag: typeof etag === "string" ? etag : null, text: isEncryptedNote(text) ? null : text });
      }
      return result;
    };
  }
  return {
    /** The operation's own answer, once what it saved is handed over; a failed operation hands nothing over. */
    async after(ctx, workspaceId, operation) {
      const result = await operation;
      await this.handOver(ctx, workspaceId);
      return result;
    },
    async handOver(ctx, workspaceId, door = undefined) {
      if (saved.length === 0) return 0;
      const taken = saved.splice(0, saved.length);
      let handed = 0;
      try {
        const form = door === undefined ? (consoleWorkspaceClient(ctx, workspaceId, { caller: "formWake" })?.form as FormDoor | undefined) ?? null : door;
        if (form === null) return 0;
        const kind = taken.every((each) => each.text === null) ? null : await ctx.runQuery(internal.functions.vaultPeople.workspaceKind, { workspaceId }).catch(() => null);
        for (const { text, ...each } of taken) {
          try {
            if (text === null) {
              await within(Promise.resolve(form.locked?.(each)), FORM_HANDOVER_TIMEOUT_MS);
              continue;
            }
            await within(form.saved({ ...each, text, own: false, ...(kind ? { workspaceKind: kind } : {}) }), FORM_HANDOVER_TIMEOUT_MS);
            handed += 1;
          } catch {
            // The save landed; a lost hand-over is a lost wake, never a failed submission.
          }
        }
      } catch {
        // Same: nothing here fails the operation.
      }
      return handed;
    },
  };
}
