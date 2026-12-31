/**
 * The files of a workspace on a Mac: pictures and PDFs inside its notes, and files in its folders.
 *
 * The Mac app keeps them by the hash of their bytes and hands them over in pieces (`engine/src/files.rs`), so one
 * crosses the relay from another device as well as from this Mac. What arrives is checked against its hash here, and
 * the Mac checks what it is sent, so a file that came broken is never drawn and never kept.
 */
import { noteFileKind } from "@context/shared/src/noteFiles.cjs";
import { pasteImageLeafOf } from "@context/shared/src/pasteImage";
import { sha256Hex } from "../../../offline/pictureHash";
import { base64FromBytes, bytesFromBase64 } from "../imageBytes";

/** The engine's own piece, and the most one file may be. */
const PIECE = 512 * 1024;
export const LARGEST_DEVICE_FILE = 25 * 1024 * 1024;

const TYPES: Readonly<Record<string, string>> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic", heif: "image/heif",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", mp4: "video/mp4", mov: "video/quicktime", pdf: "application/pdf",
};

/** What a file is, by its name. Anything not known is a download, never a page. */
export function deviceFileType(name: string): string {
  return TYPES[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ""] ?? noteFileKind(name)?.type ?? "application/octet-stream";
}

type Ask = <T>(command: Record<string, unknown>) => Promise<T>;
type Which = { id: string } | { attachment: string };
/** Where a file goes: a new one in a folder, over the version it was opened at, or inside a note. */
export type Place = { name: string; parent?: string } | { id: string; expected: number } | { attachment: string };

/** The bytes could not be trusted. Said by whoever asked, in their own words. */
export class BrokenFile extends Error {}

export function deviceBytes(ask: Ask) {
  return {
    async read(which: Which, signal?: AbortSignal): Promise<ArrayBuffer> {
      let whole: Uint8Array<ArrayBuffer> | null = null;
      let hash = "";
      let at = 0;
      do {
        signal?.throwIfAborted();
        const piece = await ask<{ hash: string; size: number; data: string }>({ op: "file_read", ...which, at });
        const bytes = new Uint8Array(bytesFromBase64(piece.data));
        // Changed on the Mac between two pieces: started again by whoever asks again.
        if (piece.size > LARGEST_DEVICE_FILE || (whole !== null && piece.hash !== hash) || at + bytes.length > piece.size) throw new BrokenFile();
        whole ??= new Uint8Array(piece.size);
        hash = piece.hash;
        whole.set(bytes, at);
        at += bytes.length;
        if (bytes.length === 0 && at < whole.length) throw new BrokenFile();
      } while (at < whole.length);
      if ((await sha256Hex(whole.buffer)) !== hash) throw new BrokenFile();
      return whole.buffer;
    },

    /** Sends the pieces the Mac does not have, then says where the file goes. */
    async keep<T>(bytes: ArrayBuffer, place: Place): Promise<T> {
      const size = bytes.byteLength;
      const hash = await sha256Hex(bytes);
      let at = 0;
      do {
        const { have } = await ask<{ have: number }>({ op: "file_piece", hash, size, at, data: base64FromBytes(bytes.slice(at, at + PIECE)) });
        if (have <= at && size > 0) throw new BrokenFile();
        at = have;
      } while (at < size);
      return await ask<T>({ op: "file_keep", hash, size, ...place });
    },
  };
}

/** The name a pasted picture is kept under, by the same rule as in the cloud; `null` for a kind that is not a picture. */
export const pastedName = async (bytes: ArrayBuffer, contentType: string) => pasteImageLeafOf(await sha256Hex(bytes), contentType);

/** The file's own name from how a note writes it: the bare name, or with the folder the cloud keeps them in. */
export const leafOf = (target: string) => target.slice(target.lastIndexOf("/") + 1);
