/**
 * The files behind `core/capture/heldAudio.ts`: one per piece, in a folder per
 * meeting, under the app's own data.
 *
 * Each is encrypted with the key the OS keychain holds, as the credential is
 * (`core/sync/encryptedFileStore.ts`), and readable only by this user. With no
 * keychain nothing is written: a recording is never left in the clear. The file
 * name says when the piece was recorded, so there is no index to fall out of
 * step. Synchronous, so a piece is on disk before the recorder moves on.
 */

import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMeetingId } from "../core/contract.ts";
import type { AudioStore, HeldBody, HeldPiece } from "../core/capture/heldAudio.ts";
import type { EncryptedStorage } from "../core/sync/tokenStore.ts";

const NAME = /^(mic|system)_(\d+)_(\d+)_(\d+)\.audio$/;

export function fileAudioStore(directory: string, keychain: EncryptedStorage): AudioStore {
  const root = join(directory, "meeting-audio");
  const folder = (sessionId: string) => join(root, sessionId);
  const fileOf = (piece: HeldPiece) =>
    join(
      folder(piece.sessionId),
      `${piece.channel}_${String(piece.index).padStart(6, "0")}_${Math.round(piece.atMs)}_${Math.round(piece.durationMs)}.audio`,
    );
  const list = (path: string): string[] => {
    try {
      return readdirSync(path);
    } catch {
      return [];
    }
  };
  const quietly = (run: () => void) => {
    try {
      run();
    } catch {
      // Already gone, or a disk that will not say. The next pass reads the folder again.
    }
  };

  // A piece half written when the app was killed.
  for (const sessionId of list(root)) {
    for (const name of list(folder(sessionId))) {
      if (name.endsWith(".tmp")) quietly(() => rmSync(join(folder(sessionId), name), { force: true }));
    }
  }

  return {
    keep(piece: HeldPiece, body: HeldBody): boolean {
      // The id becomes a folder name, and a page chose it.
      if (!isMeetingId(piece.sessionId) || !keychain.isEncryptionAvailable()) return false;
      const path = fileOf(piece);
      const temporary = `${path}.tmp`;
      try {
        mkdirSync(folder(piece.sessionId), { recursive: true, mode: 0o700 });
        writeFileSync(temporary, keychain.encryptString(JSON.stringify(body)), { mode: 0o600 });
        renameSync(temporary, path);
        return true;
      } catch {
        quietly(() => rmSync(temporary, { force: true }));
        return false;
      }
    },

    waiting(): HeldPiece[] {
      const pieces: HeldPiece[] = [];
      for (const sessionId of list(root)) {
        if (!isMeetingId(sessionId)) continue;
        for (const name of list(folder(sessionId))) {
          const parts = NAME.exec(name);
          if (parts === null) continue;
          pieces.push({
            sessionId,
            channel: parts[1] as HeldPiece["channel"],
            index: Number(parts[2]),
            atMs: Number(parts[3]),
            durationMs: Number(parts[4]),
          });
        }
      }
      return pieces.sort(
        (a, b) => a.sessionId.localeCompare(b.sessionId) || a.atMs - b.atMs || a.channel.localeCompare(b.channel),
      );
    },

    read(piece: HeldPiece): HeldBody | null {
      try {
        const body = JSON.parse(keychain.decryptString(readFileSync(fileOf(piece)))) as Partial<HeldBody>;
        if (typeof body.audioBase64 !== "string" || typeof body.mimeType !== "string") return null;
        return {
          audioBase64: body.audioBase64,
          mimeType: body.mimeType,
          context: typeof body.context === "string" ? body.context : null,
        };
      } catch {
        return null;
      }
    },

    remove(piece: HeldPiece): void {
      quietly(() => rmSync(fileOf(piece), { force: true }));
      // Fails while anything is left in it, which is what is wanted.
      if (list(folder(piece.sessionId)).length === 0) quietly(() => rmSync(folder(piece.sessionId), { recursive: true }));
    },

    setAside(piece: HeldPiece): void {
      quietly(() => renameSync(fileOf(piece), `${fileOf(piece)}.aside`));
    },

    forgetMeeting(sessionId: string): void {
      if (isMeetingId(sessionId)) quietly(() => rmSync(folder(sessionId), { recursive: true, force: true }));
    },

    forgetAll(): void {
      quietly(() => rmSync(root, { recursive: true, force: true }));
    },
  };
}
