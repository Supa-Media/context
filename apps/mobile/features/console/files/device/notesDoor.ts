import type { LocalNotes } from "@context/desktop-bridge";
import type { CollaborationResponse, CollaborationTransport } from "../../collaboration/durable";

/** What `/collaboration` takes: which note, and typing or words to put into it. */
export type TogetherAsk = Parameters<CollaborationTransport["request"]>[1];

/**
 * The way to the notes of a workspace kept on somebody's computer. `together` asks for a note's shared document, the
 * one everybody types in; it fails as the gateway's own transport does (`collaboration/transport.ts`).
 */
export type NotesDoor = LocalNotes & {
  together?: (workspaceId: string, asked: TogetherAsk) => Promise<CollaborationResponse>;
};

/** A version of the shared document, rather than one the computer counts. */
export const isShared = (etag: string | undefined): etag is string => etag?.startsWith("c2.") === true;

/** The shared document a version is of. Every note has one of its own, wherever it is moved. */
export const documentOf = (etag: string | null | undefined): string | undefined => etag?.split(".")[1];
