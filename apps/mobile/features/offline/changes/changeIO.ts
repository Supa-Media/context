import { toFileError } from "../../console/files/browser/errors";
import type { OpenNote } from "../../console/files/types";
import { currentEpoch } from "../epoch";
import { classifyWriteFailure } from "../sync";
import type { ChangeIO } from "./sendChanges";

interface Notes {
  maySend?(): boolean;
  readNote(path: string): Promise<OpenNote>;
  writeNote(path: string, text: string, etag: string, noteId: string): Promise<unknown>;
  whereIs(noteId: string): Promise<string | null>;
}

function refusal(error: unknown) {
  const file = toFileError(error);
  const { kind } = classifyWriteFailure(file);
  const transport = error as { status?: number; data?: { status?: number } } | null;
  const status = transport?.status ?? transport?.data?.status;
  if (kind === "failed" || kind === "later" || file.code === "STORAGE_UNSAFE" ||
    /^(?:HTTP[_ -]?)?(?:429|5[0-9]{2})$/.test(file.code) ||
    status === 429 || (status !== undefined && status >= 500 && status < 600)) throw error;
  return ["CONFLICT", "MOVED", "FILE_NOT_FOUND"].includes(file.code) ? "conflict" : "refused";
}

export function changeIO({ readNote, writeNote, whereIs, maySend }: Notes): ChangeIO {
  const epoch = currentEpoch();
  const mine = () => epoch === currentEpoch() && maySend?.() !== false;
  return {
    async read(noteId, path) {
      if (!mine()) return null;
      const latest = await whereIs(noteId);
      for (const at of new Set([latest, path])) {
        if (!at || !mine()) continue;
        try {
          const note = await readNote(at);
          if (note.noteId === noteId && mine()) return { ...note, noteId };
        } catch (error) {
          refusal(error);
        }
      }
      return null;
    },
    async write(path, text, etag, noteId) {
      if (!mine()) return "refused";
      try {
        await writeNote(path, text, etag, noteId);
        return "saved";
      } catch (error) {
        return refusal(error);
      }
    },
  };
}
