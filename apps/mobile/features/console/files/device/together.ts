/**
 * Typing in a note kept on this very computer. The engine every other device reaches through the gateway
 * (`apps/mcp/src/live/localTyping.js`) runs here against this computer's own door, so typing needs no connection.
 */
import { answerOneNote, type OneNote, type OneNoteNode } from "@context/collaboration";
import type { LocalNotes, LocalNotesReply } from "@context/desktop-bridge";
import type { CollaborationResponse } from "../../collaboration/durable";
import type { TogetherAsk } from "./notesDoor";

/** What a refusal of the engine's is as a status, which is how the editor hears one from the gateway. */
const STATUS: Readonly<Record<string, number>> = {
  INVALID_UPDATE: 400, INVALID_ARGUMENT: 400, UPDATE_TOO_LARGE: 400, NOTE_TOO_LARGE: 413,
  BASE_MISSING: 409, CONFLICT: 409, GENERATION_MISMATCH: 409, INELIGIBLE_DOCUMENT: 409,
};

/** The computer's own no. One about its sign-in is a failure to be tried again: the words are its owner's. */
class Said extends Error {
  constructor({ status, error }: Extract<LocalNotesReply, { ok: false }>, readonly elsewhere = error === "not_here") {
    super(String(status === 401 || status === 403 ? 503 : status));
  }
}

/** `typed`: what everybody else in the note is told. Null when the note is on another computer. */
export async function togetherHere(own: LocalNotes, workspaceId: string, asked: TogetherAsk): Promise<{
  answer: CollaborationResponse; typed?: { id: string; document: string; etag: string };
} | null> {
  const ask = async <T,>(command: Record<string, unknown>): Promise<T> => {
    const reply = await own(workspaceId, command);
    if (reply.ok) return reply.value as T;
    throw new Said(reply);
  };
  try {
    const { node, result, before } = await answerOneNote({
      read: (which) => ask<OneNote>({ op: "together_read", ...which }),
      save: (change) => ask<OneNoteNode>({ op: "together_save", ...change }).catch((error) => {
        if (error instanceof Said && error.message === "409") return null;
        throw error;
      }),
    }, asked);
    return { answer: result, ...(before === undefined ? {} : { typed: { id: node.id, document: result.documentId, etag: result.etag } }) };
  } catch (error) {
    if (error instanceof Said) {
      if (error.elsewhere) return null;
      throw error;
    }
    throw new Error(String(STATUS[(error as { code?: string }).code ?? ""] ?? 503));
  }
}
