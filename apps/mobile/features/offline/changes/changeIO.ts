import { toFileError } from "../../console/files/browser/errors";
import type { OpenNote } from "../../console/files/types";
import { currentEpoch } from "../epoch";
import { classifyWriteFailure } from "../sync";
import type { ChangeIO } from "./sendChanges";

interface Notes {
  readNote(path: string): Promise<OpenNote>;
  writeNote(path: string, text: string, etag: string, noteId: string): Promise<unknown>;
  whereIs(noteId: string): Promise<string | null>;
}

function refusal(error: unknown) {
  const file = toFileError(error);
  const { kind } = classifyWriteFailure(file);
  if (kind === "failed" || kind === "later") throw error;
  return file.code === "CONFLICT" ? "conflict" : "refused";
}

export function changeIO({ readNote, writeNote, whereIs }: Notes): ChangeIO {
  const epoch = currentEpoch();
  return {
    async read(noteId, path) {
      if (epoch !== currentEpoch()) return null;
      const latest = await whereIs(noteId);
      for (const at of new Set([latest, path])) {
        if (!at || epoch !== currentEpoch()) continue;
        try {
          const note = await readNote(at);
          if (note.noteId === noteId && epoch === currentEpoch()) return { ...note, noteId };
        } catch (error) {
          refusal(error);
        }
      }
      return null;
    },
    async write(path, text, etag, noteId) {
      if (epoch !== currentEpoch()) return "refused";
      try {
        await writeNote(path, text, etag, noteId);
        return "saved";
      } catch (error) {
        return refusal(error);
      }
    },
  };
}
